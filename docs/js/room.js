(() => {
  const code = new URLSearchParams(window.location.search).get('code')?.trim().toUpperCase() || '';
  const configuredBackend = (window.SHAREROOM_BACKEND_URL || '').trim().replace(/\/$/, '');
  const runningOnGitHubPages = window.location.hostname.endsWith('github.io');
  const isLocalFrontend = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  const backendUrl = configuredBackend || (isLocalFrontend && window.location.port !== '5000' ? `${window.location.protocol}//${window.location.hostname}:5000` : window.location.origin);
  const socket = io(backendUrl, { transports: ['websocket', 'polling'], autoConnect: false });
  const video = document.getElementById('screen-video');
  const stage = document.getElementById('stage');
  const empty = document.getElementById('stage-empty');
  const statusPill = document.getElementById('status-pill');
  const statusText = document.getElementById('status-text');
  const count = document.getElementById('participant-count');
  const shareButton = document.getElementById('share-button');
  const shareButtonText = document.getElementById('share-button-text');
  const title = document.getElementById('stage-title');
  const copy = document.getElementById('stage-copy');
  const controlTitle = document.getElementById('control-title');
  const controlCopy = document.getElementById('control-copy');
  const errorBox = document.getElementById('room-error');
  const audioBadge = document.getElementById('audio-badge');
  let joined = false, sharing = false, localStream = null, sharerId = null;
  const peers = new Map();
  const earlyCandidates = new Map();

  let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
  document.getElementById('room-code').textContent = code || '------';
  document.getElementById('heading-code').textContent = code || '------';
  if (!/^[A-Z0-9]{6}$/.test(code)) showError('This room link is missing a valid six-character code. Return home and join with a room code.');
  if (runningOnGitHubPages && !configuredBackend) showError('Set your backend URL in js/config.js before joining rooms.');
  else if (runningOnGitHubPages && !configuredBackend.startsWith('https://')) showError('The GitHub Pages backend URL must start with https://.');
  fetch(`${backendUrl}/api/ice-config`).then(response => response.ok ? response.json() : null).then(config => { if (config?.iceServers?.length) iceServers = config.iceServers; }).catch(() => {});

  function signal(target, payload) { socket.emit('webrtc_signal', { target, payload }); }
  function setStatus(value) {
    statusPill.classList.toggle('is-sharing', value === 'Sharing'); statusPill.classList.toggle('is-off', value === 'Not Sharing'); statusText.textContent = value;
    if (value === 'Sharing') { title.textContent = 'A screen is being shared'; copy.textContent = 'You’re watching live in this room.'; }
    else { title.textContent = value === 'Waiting' ? 'Waiting for a screen' : 'Screen sharing has ended'; copy.textContent = value === 'Waiting' ? 'Start sharing to let everyone in this room watch.' : 'Start sharing whenever you’re ready.'; }
  }
  function setSharingControls(on) {
    sharing = on; shareButton.classList.toggle('is-stop', on); shareButtonText.textContent = on ? 'Stop sharing' : 'Start sharing';
    controlTitle.textContent = on ? 'You’re sharing your screen' : 'Ready when you are'; controlCopy.textContent = on ? 'Everyone in this room can see your screen.' : 'Your camera is never accessed.';
  }
  function closePeer(id) { const pc = peers.get(id); if (pc) { pc.onicecandidate = pc.ontrack = pc.onconnectionstatechange = null; pc.close(); peers.delete(id); } }
  function closeAllPeers() { for (const id of [...peers.keys()]) closePeer(id); earlyCandidates.clear(); }
  function displayStream(stream) {
    video.muted = true;
    video.srcObject = stream;
    video.classList.add('visible');
    empty.hidden = true;
    audioBadge.hidden = stream.getAudioTracks().length === 0;
    audioBadge.textContent = '♫ Turn audio on';
    audioBadge.setAttribute('aria-pressed', 'false');
    video.play().catch(() => showError('Could not play the shared screen. Click the video or reload this room.'));
  }
  function clearStream() { video.pause(); video.srcObject = null; video.classList.remove('visible'); empty.hidden = false; audioBadge.hidden = true; }

  async function createPeer(viewerId) {
    if (!sharing || !localStream || peers.has(viewerId)) return;
    const pc = new RTCPeerConnection({ iceServers }); pc.pendingCandidates = []; peers.set(viewerId, pc);
    localStream.getTracks().forEach(track => pc.addTrack(track, localStream));
    pc.onicecandidate = event => { if (event.candidate) signal(viewerId, { type: 'candidate', candidate: event.candidate }); };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') { showError('The viewer connection failed. Try again or configure a TURN server for this network.'); closePeer(viewerId); }
      else if (pc.connectionState === 'closed') closePeer(viewerId);
    };
    try { const offer = await pc.createOffer(); await pc.setLocalDescription(offer); signal(viewerId, { type: 'offer', description: pc.localDescription }); }
    catch (error) { closePeer(viewerId); showError('Could not connect to a viewer. They can rejoin the room and try again.'); }
  }

  async function startSharing() {
    if (!joined || sharing) return;
    errorBox.textContent = '';
    if (!navigator.mediaDevices?.getDisplayMedia) { showError('Screen sharing is unavailable here. Use a current browser over HTTPS or localhost.'); return; }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      if (!stream.getVideoTracks().length) { stream.getTracks().forEach(track => track.stop()); showError('Your browser did not provide a screen video track.'); return; }
      localStream = stream; setSharingControls(true); setStatus('Sharing');
      const audio = stream.getAudioTracks().length > 0;
      controlCopy.textContent = audio ? 'Screen and system audio are available to viewers.' : 'Screen is shared. System audio is unavailable for this selection.';
      stream.getVideoTracks()[0].addEventListener('ended', stopSharing, { once: true });
      socket.emit('start_sharing');
    } catch (error) {
      if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') showError('Screen sharing was cancelled or permission was denied.');
      else showError(`Could not start screen sharing: ${error.message || 'please try again.'}`);
    }
  }
  function stopSharing() {
    if (!localStream) return;
    localStream.getTracks().forEach(track => track.stop()); localStream = null; closeAllPeers(); setSharingControls(false); setStatus('Not Sharing'); socket.emit('stop_sharing');
  }
  function showError(message) { errorBox.textContent = message; }

  shareButton.addEventListener('click', () => sharing ? stopSharing() : startSharing());
  document.getElementById('copy-code').addEventListener('click', async event => {
    const button = event.currentTarget;
    try { await navigator.clipboard.writeText(window.location.href); button.textContent = '✓'; setTimeout(() => button.textContent = '▢', 1300); }
    catch { showError('Could not copy the room link. Select and copy the address bar URL.'); }
  });
  document.getElementById('fullscreen').addEventListener('click', () => { if (!document.fullscreenElement) stage.requestFullscreen?.(); else document.exitFullscreen?.(); });
  audioBadge.addEventListener('click', () => {
    if (!video.srcObject || !video.srcObject.getAudioTracks().length) return;
    video.muted = !video.muted;
    audioBadge.textContent = video.muted ? '♫ Turn audio on' : '♫ Mute audio';
    audioBadge.setAttribute('aria-pressed', String(!video.muted));
    if (!video.muted) video.play().catch(() => {});
  });
  window.addEventListener('beforeunload', () => { closeAllPeers(); if (localStream) localStream.getTracks().forEach(track => track.stop()); socket.emit('leave_room'); socket.disconnect(); });

  socket.on('connect', () => { if (/^[A-Z0-9]{6}$/.test(code)) socket.emit('join_room', { code }); });
  socket.on('joined', state => { joined = true; count.textContent = state.participants; if (state.sharing) setStatus('Sharing'); else setStatus('Waiting'); });
  socket.on('room_state', state => { count.textContent = state.participants; if (state.sharing && !sharing) setStatus('Sharing'); else if (!state.sharing && !sharing && statusText.textContent === 'Sharing') { setStatus('Not Sharing'); clearStream(); } });
  socket.on('room_error', payload => showError(payload.message || 'Something went wrong.'));
  socket.on('sharing_denied', payload => { if (localStream) { localStream.getTracks().forEach(track => track.stop()); localStream = null; } closeAllPeers(); setSharingControls(false); setStatus('Not Sharing'); showError(payload.message || 'Someone is already sharing in this room.'); });
  socket.on('sharing_granted', () => { for (const viewerId of peers.keys()) closePeer(viewerId); });
  socket.on('sharing_started', payload => { sharerId = payload.sharer; if (sharerId !== socket.id) setStatus('Sharing'); });
  socket.on('sharing_stopped', () => { sharerId = null; closeAllPeers(); if (!sharing) { clearStream(); setStatus('Not Sharing'); } });
  socket.on('viewer_joined', payload => { if (payload.viewer) createPeer(payload.viewer); });
  socket.on('existing_sharer', payload => { sharerId = payload.sharer; setStatus('Sharing'); });
  socket.on('webrtc_signal', async ({ sender, payload }) => {
    if (!sender || !payload || !payload.type) return;
    if (payload.type === 'offer') {
      if (sharing) return;
      closePeer(sender); const pc = new RTCPeerConnection({ iceServers }); pc.pendingCandidates = earlyCandidates.get(sender) || []; earlyCandidates.delete(sender); peers.set(sender, pc);
      pc.ontrack = event => displayStream(event.streams[0] || new MediaStream([event.track]));
      pc.onicecandidate = event => { if (event.candidate) signal(sender, { type: 'candidate', candidate: event.candidate }); };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') { closePeer(sender); if (!sharing) clearStream(); showError('The screen connection failed. Try again or configure a TURN server for this network.'); }
        else if (pc.connectionState === 'closed') { closePeer(sender); if (!sharing) clearStream(); }
      };
      try { await pc.setRemoteDescription(payload.description); for (const candidate of pc.pendingCandidates.splice(0)) await pc.addIceCandidate(candidate); const answer = await pc.createAnswer(); await pc.setLocalDescription(answer); signal(sender, { type: 'answer', description: pc.localDescription }); }
      catch { closePeer(sender); showError('Could not connect to the shared screen. Please rejoin the room.'); }
    } else {
      const pc = peers.get(sender);
      if (!pc) {
        if (payload.type === 'candidate' && payload.candidate) { const candidates = earlyCandidates.get(sender) || []; candidates.push(payload.candidate); earlyCandidates.set(sender, candidates); }
        return;
      }
      try { if (payload.type === 'answer') { await pc.setRemoteDescription(payload.description); for (const candidate of pc.pendingCandidates.splice(0)) await pc.addIceCandidate(candidate); } else if (payload.type === 'candidate' && payload.candidate) { if (pc.remoteDescription) await pc.addIceCandidate(payload.candidate); else pc.pendingCandidates.push(payload.candidate); } }
      catch { closePeer(sender); showError('A screen connection message could not be applied. Please rejoin the room and try again.'); }
    }
  });
  socket.on('disconnect', () => { joined = false; closeAllPeers(); if (!sharing) { clearStream(); setStatus('Waiting'); } showError('Connection lost. Reconnecting…'); });
  socket.on('connect_error', () => showError('Could not connect to ShareRoom. Check your connection and reload.'));
  if (!runningOnGitHubPages || configuredBackend.startsWith('https://')) socket.connect();
})();
