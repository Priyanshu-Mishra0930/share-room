const createButton = document.getElementById('create-room');
const joinForm = document.getElementById('join-form');
const codeInput = document.getElementById('room-code');
const errorBox = document.getElementById('home-error');
const configuredBackend = (window.SHAREROOM_BACKEND_URL || '').trim().replace(/\/$/, '');
const runningOnGitHubPages = window.location.hostname.endsWith('github.io');
const isLocalFrontend = ['localhost', '127.0.0.1'].includes(window.location.hostname);
const backendUrl = configuredBackend || (isLocalFrontend && window.location.port !== '5000' ? `${window.location.protocol}//${window.location.hostname}:5000` : window.location.origin);

function showError(message) { errorBox.textContent = message; }
createButton.addEventListener('click', async () => {
  createButton.disabled = true; createButton.textContent = 'Creating room…'; showError('');
  try {
    if (runningOnGitHubPages && !configuredBackend) throw new Error('Set your backend URL in js/config.js before creating rooms.');
    if (runningOnGitHubPages && !configuredBackend.startsWith('https://')) throw new Error('The GitHub Pages backend URL must start with https://.');
    const response = await fetch(`${backendUrl}/api/rooms`, { method: 'POST', headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' }, body: '{}' });
    if (!response.ok) throw new Error('Could not create a room. Check the backend URL and its CORS_ALLOWED_ORIGINS setting.');
    const room = await response.json(); const roomUrl = new URL('./room.html', window.location.href); roomUrl.searchParams.set('code', room.code); window.location.assign(roomUrl);
  } catch (error) { showError(error.message || 'Could not reach the backend. Check its URL and CORS setting.'); createButton.disabled = false; createButton.innerHTML = '<span class="button-icon">＋</span> Create a room'; }
});
joinForm.addEventListener('submit', (event) => {
  event.preventDefault(); const code = codeInput.value.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) { showError('Enter a six-character room code.'); codeInput.focus(); return; }
  showError(''); const roomUrl = new URL('./room.html', window.location.href); roomUrl.searchParams.set('code', code); window.location.assign(roomUrl);
});
codeInput.addEventListener('input', () => { codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); if (errorBox.textContent) showError(''); });
