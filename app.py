import os
import secrets
import string
import time
from threading import RLock

from flask import Flask, jsonify, request
from flask_cors import CORS
from flask_socketio import SocketIO, emit, join_room, leave_room

app = Flask(__name__)
app.config["SECRET_KEY"] = os.getenv("SECRET_KEY", secrets.token_hex(32))
default_origins = "http://127.0.0.1:5500,http://localhost:5500"
allowed_origins = [origin.strip() for origin in os.getenv("CORS_ALLOWED_ORIGINS", default_origins).split(",") if origin.strip()]
CORS(app, resources={r"/api/*": {"origins": allowed_origins}})
socketio = SocketIO(app, cors_allowed_origins=allowed_origins or None, async_mode="threading", max_http_buffer_size=100_000)

# room_code -> {members: set(sid), sharer: sid | None}
rooms = {}
sid_rooms = {}
lock = RLock()
CODE_CHARS = string.ascii_uppercase + string.digits
ROOM_CODE_TTL_SECONDS = 900


def prune_expired_rooms():
    now = time.monotonic()
    with lock:
        expired = [code for code, room in rooms.items() if not room["members"] and now - room["created_at"] > ROOM_CODE_TTL_SECONDS]
        for code in expired:
            del rooms[code]


def room_snapshot(code):
    room = rooms.get(code)
    return {"code": code, "participants": len(room["members"]), "sharing": room["sharer"] is not None} if room else None


def broadcast_state(code):
    state = room_snapshot(code)
    if state:
        socketio.emit("room_state", state, to=code)


def remove_member(sid, notify=True):
    with lock:
        code = sid_rooms.pop(sid, None)
        if not code or code not in rooms:
            return
        room = rooms[code]
        was_sharer = room["sharer"] == sid
        room["members"].discard(sid)
        if was_sharer:
            room["sharer"] = None
    leave_room(code, sid=sid)
    if notify and was_sharer:
        socketio.emit("sharing_stopped", {"reason": "sharer_left"}, to=code)
    if notify:
        broadcast_state(code)
    with lock:
        if code in rooms and not rooms[code]["members"]:
            del rooms[code]


@app.post("/api/rooms")
def create_room():
    if not request.is_json:
        return jsonify({"error": "Send a JSON request."}), 415
    prune_expired_rooms()
    with lock:
        while True:
            code = "".join(secrets.choice(CODE_CHARS) for _ in range(6))
            if code not in rooms:
                rooms[code] = {"members": set(), "sharer": None, "created_at": time.monotonic()}
                break
    return jsonify({"code": code})


@app.get("/api/rooms/<code>")
def room_exists(code):
    code = code.upper()
    if len(code) != 6 or any(char not in CODE_CHARS for char in code):
        return jsonify({"error": "That room does not exist. Check the code and try again."}), 404
    prune_expired_rooms()
    with lock:
        state = room_snapshot(code)
    if not state:
        return jsonify({"error": "That room does not exist. Check the code and try again."}), 404
    return jsonify(state)


@app.get("/health")
def health():
    return jsonify({"status": "ok"})


@app.get("/")
def backend_root():
    return jsonify({"service": "ShareRoom backend", "health": "/health"})


@app.get("/api/ice-config")
def ice_config():
    servers = [{"urls": "stun:stun.l.google.com:19302"}]
    turn_urls = [url.strip() for url in os.getenv("TURN_URLS", "").split(",") if url.strip()]
    if turn_urls:
        servers.append({"urls": turn_urls, "username": os.getenv("TURN_USERNAME", ""), "credential": os.getenv("TURN_CREDENTIAL", "")})
    return jsonify({"iceServers": servers})


@socketio.on("join_room")
def on_join(data):
    prune_expired_rooms()
    if not isinstance(data, dict):
        emit("room_error", {"message": "Enter a valid six-character room code."})
        return
    code = str(data.get("code", "")).strip().upper()
    if not code or len(code) != 6:
        emit("room_error", {"message": "Enter a valid six-character room code."})
        return
    with lock:
        if code not in rooms:
            emit("room_error", {"message": "That room does not exist. Check the code and try again."})
            return
        previous = sid_rooms.get(request.sid)
        if previous == code:
            emit("joined", room_snapshot(code))
            return
    if previous:
        remove_member(request.sid)
    with lock:
        room = rooms.get(code)
        if not room:
            emit("room_error", {"message": "That room is no longer available."})
            return
        room["members"].add(request.sid)
        sid_rooms[request.sid] = code
        sharer = room["sharer"]
    join_room(code)
    emit("joined", room_snapshot(code))
    if sharer:
        emit("existing_sharer", {"sharer": sharer})
        socketio.emit("viewer_joined", {"viewer": request.sid}, to=sharer)
    broadcast_state(code)


@socketio.on("leave_room")
def on_leave(_data=None):
    remove_member(request.sid)


@socketio.on("start_sharing")
def on_start_sharing(_data=None):
    with lock:
        code = sid_rooms.get(request.sid)
        room = rooms.get(code) if code else None
        if not room:
            emit("room_error", {"message": "Join a room before sharing."})
            return
        if room["sharer"] and room["sharer"] != request.sid:
            emit("sharing_denied", {"message": "Someone is already sharing in this room."})
            return
        room["sharer"] = request.sid
        viewers = [member for member in room["members"] if member != request.sid]
    emit("sharing_granted")
    socketio.emit("sharing_started", {"sharer": request.sid}, to=code)
    broadcast_state(code)
    for viewer in viewers:
        socketio.emit("viewer_joined", {"viewer": viewer}, to=request.sid)


@socketio.on("stop_sharing")
def on_stop_sharing(_data=None):
    with lock:
        code = sid_rooms.get(request.sid)
        room = rooms.get(code) if code else None
        if not room or room["sharer"] != request.sid:
            return
        room["sharer"] = None
    socketio.emit("sharing_stopped", {"reason": "stopped"}, to=code)
    broadcast_state(code)


@socketio.on("webrtc_signal")
def on_webrtc_signal(data):
    if not isinstance(data, dict):
        return
    target = data.get("target")
    payload = data.get("payload")
    if not isinstance(target, str) or not isinstance(payload, dict) or payload.get("type") not in {"offer", "answer", "candidate"}:
        return
    with lock:
        code = sid_rooms.get(request.sid)
        room = rooms.get(code) if code else None
        if not room or target not in room["members"] or target == request.sid:
            return
        # Only the current sharer may signal viewers; viewers may answer/candidate back to sharer.
        if request.sid != room["sharer"] and target != room["sharer"]:
            return
    socketio.emit("webrtc_signal", {"sender": request.sid, "payload": payload}, to=target)


@socketio.on("disconnect")
def on_disconnect():
    remove_member(request.sid)


if __name__ == "__main__":
    socketio.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "5000")), debug=os.getenv("FLASK_DEBUG") == "1", allow_unsafe_werkzeug=True)
