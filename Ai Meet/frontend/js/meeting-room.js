let socket = null;
let localStream = null;
let peerConnections = {};
let currentMeetingId = null;
let isMicOn = true;
let isCamOn = true;
let timerInterval = null;
let startTime = null;
let isHandRaised = false;
let isSharing = false;
let sidebarOpen = true;

const ICE_SERVERS = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

async function startMeetingRoom(meetingId) {
  currentMeetingId = meetingId;
  showScreen('meeting-room');

  // UI setup
  document.getElementById('room-meeting-id').textContent = 'ID: ' + meetingId;
  document.getElementById('room-meeting-title').textContent = 'Loading…';
  document.getElementById('video-grid').innerHTML = `<div class="video-tile local-tile">
    <video id="local-video" autoplay muted playsinline></video>
    <div class="video-label" id="local-label">You (${currentUser.name})</div>
    <div class="video-no-cam hidden" id="local-no-cam">📷 Camera Off</div>
  </div>`;
  document.getElementById('room-chat-msgs').innerHTML = '';
  document.getElementById('ai-result-area').innerHTML = '<p class="ai-placeholder">AI tools will appear here…</p>';
  document.getElementById('room-notes').value = '';
  document.getElementById('participants-list').innerHTML = '';

  // Show end button for host
  try {
    const data = await API.get(`/meetings/${meetingId}`);
    const meeting = data.meeting;
    document.getElementById('room-meeting-title').textContent = meeting.title;
    // Only admin can end the meeting for everyone
    if (isAdminUser()) {
      document.getElementById('end-meeting-btn').style.display = 'inline-flex';
    }
    await API.post(`/meetings/${meetingId}/join`, {});
  } catch (e) { console.warn('Join API failed:', e); }

  // Load existing notes & messages
  loadRoomNotes(meetingId);
  loadRoomMessages(meetingId);

  // Media
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    document.getElementById('local-video').srcObject = localStream;
  } catch {
    showToast('Camera/mic not available', 'error');
    localStream = null;
  }

  // Timer
  startTime = Date.now();
  timerInterval = setInterval(updateTimer, 1000);

  // Socket
  socket = io('http://localhost:5000');
  socket.emit('join_room', { room: meetingId, user_id: currentUser._id, user_name: currentUser.name });

  socket.on('user_joined', (data) => {
    addParticipant(data);
    appendRoomMessage({ user_name: data.user_name, content: `${data.user_name} joined`, type: 'system' });
    if (data.user_id !== currentUser._id) initPeerConnection(data.user_id);
  });

  socket.on('user_left', (data) => {
    removeParticipantVideo(data.user_id);
    appendRoomMessage({ user_name: data.user_name, content: `${data.user_name} left`, type: 'system' });
  });

  socket.on('new_message', (msg) => appendRoomMessage(msg));

  socket.on('webrtc_offer', async (data) => {
    if (data.target !== currentUser._id) return;
    const pc = getOrCreatePC(data.from);
    await pc.setRemoteDescription(new RTCSessionDescription(data.offer));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socket.emit('webrtc_answer', { room: meetingId, from: currentUser._id, target: data.from, answer });
  });

  socket.on('webrtc_answer', async (data) => {
    if (data.target !== currentUser._id) return;
    const pc = peerConnections[data.from];
    if (pc) await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
  });

  socket.on('webrtc_ice', (data) => {
    if (data.target !== currentUser._id) return;
    const pc = peerConnections[data.from];
    if (pc) pc.addIceCandidate(new RTCIceCandidate(data.candidate)).catch(() => {});
  });

  socket.on('hand_raised', (data) => {
    if (data.user_id !== currentUser._id) showToast(`✋ ${data.user_name} raised their hand`, 'info');
  });

  socket.on('meeting_ended', () => {
    showToast('Meeting ended by host', 'info');
    leaveMeeting();
  });
}

function getOrCreatePC(peerId) {
  if (peerConnections[peerId]) return peerConnections[peerId];
  return initPeerConnection(peerId);
}

function initPeerConnection(peerId) {
  const pc = new RTCPeerConnection(ICE_SERVERS);
  peerConnections[peerId] = pc;

  if (localStream) localStream.getTracks().forEach(t => pc.addTrack(t, localStream));

  pc.ontrack = (evt) => addRemoteVideo(peerId, evt.streams[0]);

  pc.onicecandidate = (evt) => {
    if (evt.candidate) {
      socket.emit('webrtc_ice', { room: currentMeetingId, from: currentUser._id, target: peerId, candidate: evt.candidate });
    }
  };

  pc.createOffer().then(offer => {
    pc.setLocalDescription(offer);
    socket.emit('webrtc_offer', { room: currentMeetingId, from: currentUser._id, target: peerId, offer });
  }).catch(() => {});

  return pc;
}

function addRemoteVideo(peerId, stream) {
  const existing = document.getElementById('video-' + peerId);
  if (existing) { existing.srcObject = stream; return; }
  const grid = document.getElementById('video-grid');
  grid.classList.add('multi');
  const tile = document.createElement('div');
  tile.className = 'video-tile';
  tile.id = 'tile-' + peerId;
  tile.innerHTML = `<video id="video-${peerId}" autoplay playsinline></video><div class="video-label">${peerId}</div>`;
  grid.appendChild(tile);
  document.getElementById('video-' + peerId).srcObject = stream;
}

function removeParticipantVideo(peerId) {
  const tile = document.getElementById('tile-' + peerId);
  if (tile) tile.remove();
  if (peerConnections[peerId]) { peerConnections[peerId].close(); delete peerConnections[peerId]; }
}

function toggleMic() {
  isMicOn = !isMicOn;
  if (localStream) localStream.getAudioTracks().forEach(t => t.enabled = isMicOn);
  const btn = document.getElementById('mic-btn');
  btn.textContent = isMicOn ? '🎙' : '🔇';
  btn.classList.toggle('muted', !isMicOn);
  socket.emit('user_media_toggle', { room: currentMeetingId, user_id: currentUser._id, mic: isMicOn });
}

function toggleCamera() {
  isCamOn = !isCamOn;
  if (localStream) localStream.getVideoTracks().forEach(t => t.enabled = isCamOn);
  const btn = document.getElementById('cam-btn');
  btn.textContent = isCamOn ? '📹' : '📷';
  btn.classList.toggle('muted', !isCamOn);
  document.getElementById('local-no-cam')?.classList.toggle('hidden', isCamOn);
  socket.emit('user_media_toggle', { room: currentMeetingId, user_id: currentUser._id, cam: isCamOn });
}

async function toggleScreenShare() {
  if (isSharing) {
    isSharing = false;
    document.getElementById('share-btn').classList.remove('active');
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      localStream = camStream;
      document.getElementById('local-video').srcObject = camStream;
    } catch {}
    return;
  }
  try {
    const screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
    localStream = screen;
    document.getElementById('local-video').srcObject = screen;
    isSharing = true;
    document.getElementById('share-btn').classList.add('active');
    screen.getVideoTracks()[0].onended = () => toggleScreenShare();
  } catch { showToast('Screen share cancelled', 'info'); }
}

function toggleRaiseHand() {
  isHandRaised = !isHandRaised;
  document.getElementById('raise-hand-btn').classList.toggle('active', isHandRaised);
  socket.emit('raise_hand', { room: currentMeetingId, user_id: currentUser._id, user_name: currentUser.name, raised: isHandRaised });
}

function toggleRoomSidebar() {
  sidebarOpen = !sidebarOpen;
  document.getElementById('room-sidebar').classList.toggle('collapsed', !sidebarOpen);
}

function switchRoomTab(tab) {
  document.querySelectorAll('.rs-tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.rs-content').forEach(c => c.classList.remove('active'));
  document.getElementById(`rs-tab-${tab}`)?.classList.add('active');
  document.getElementById(`rs-content-${tab}`)?.classList.add('active');
  if (!sidebarOpen) { sidebarOpen = true; document.getElementById('room-sidebar').classList.remove('collapsed'); }
}

function sendRoomMessage() {
  const input = document.getElementById('room-chat-input');
  const content = input.value.trim();
  if (!content || !socket) return;
  socket.emit('send_message', { room: currentMeetingId, user_id: currentUser._id, user_name: currentUser.name, content });
  input.value = '';
}

function appendRoomMessage(msg) {
  const container = document.getElementById('room-chat-msgs');
  const isOwn = msg.user_id === currentUser._id;
  const isSystem = msg.type === 'system';
  const time = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  if (isSystem) {
    container.insertAdjacentHTML('beforeend', `<div style="text-align:center;font-size:0.72rem;color:var(--text-muted);padding:4px 0">${msg.content}</div>`);
  } else {
    container.insertAdjacentHTML('beforeend', `<div class="room-msg ${isOwn ? 'own' : ''}">
      <div class="msg-sender">${msg.user_name}</div>
      <div class="msg-content">${msg.content}</div>
      <div class="msg-ts">${time}</div>
    </div>`);
  }
  container.scrollTop = container.scrollHeight;
}

async function loadRoomMessages(meetingId) {
  try {
    const data = await API.get(`/meetings/${meetingId}/messages`);
    (data.messages || []).forEach(m => appendRoomMessage(m));
  } catch {}
}

async function loadRoomNotes(meetingId) {
  try {
    const data = await API.get(`/meetings/${meetingId}/notes`);
    if (data.notes) document.getElementById('room-notes').value = data.notes.content || '';
  } catch {}
}

async function saveNotes() {
  const content = document.getElementById('room-notes').value;
  try {
    await API.post(`/meetings/${currentMeetingId}/notes`, { content });
    showToast('Notes saved!', 'success');
  } catch { showToast('Failed to save notes', 'error'); }
}

function addParticipant(data) {
  const list = document.getElementById('participants-list');
  const existing = document.getElementById('p-' + data.user_id);
  if (existing) return;
  const initial = data.user_name ? data.user_name[0].toUpperCase() : '?';
  list.insertAdjacentHTML('beforeend', `<div class="participant-row" id="p-${data.user_id}">
    <div class="p-avatar">${initial}</div>
    <div class="p-name">${data.user_name}</div>
    <div class="p-badges"><span class="p-badge">🎙</span><span class="p-badge">📹</span></div>
  </div>`);
}

function updateTimer() {
  const elapsed = Math.floor((Date.now() - startTime) / 1000);
  const m = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const s = String(elapsed % 60).padStart(2, '0');
  document.getElementById('room-timer').textContent = `${m}:${s}`;
}

async function endMeeting() {
  if (!confirm('End this meeting for everyone?')) return;
  try {
    await API.post(`/meetings/${currentMeetingId}/end`, {});
  } catch {}
  leaveMeeting();
}

function leaveMeeting() {
  if (socket) { socket.emit('leave_room', { room: currentMeetingId, user_id: currentUser._id }); socket.disconnect(); socket = null; }
  if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
  Object.values(peerConnections).forEach(pc => pc.close());
  peerConnections = {};
  clearInterval(timerInterval);
  currentMeetingId = null;
  isMicOn = true; isCamOn = true; isSharing = false; isHandRaised = false;
  showScreen('main-screen');
  loadMeetings();
}
