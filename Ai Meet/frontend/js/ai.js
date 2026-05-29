let aiChatHistory = [];

// ── Meeting Room AI ──────────────────────────────────────────────────────────

async function generateSummary() {
  setAIResult('<div class="ai-loading"><div class="spinner"></div>Generating summary…</div>');
  const notes = document.getElementById('room-notes').value;
  const msgs = Array.from(document.querySelectorAll('#room-chat-msgs .msg-content')).map(el => el.textContent).join('\n');
  try {
    const data = await API.post('/ai/summarize', { transcript: msgs, notes, meeting_id: currentMeetingId });
    setAIResult(`<div class="ai-result-section"><h5>📋 Meeting Summary</h5><pre>${data.summary}</pre></div>`);
  } catch (e) {
    setAIResult(`<p style="color:var(--danger)">${e.message}</p>`);
  }
}

async function extractActionItems() {
  setAIResult('<div class="ai-loading"><div class="spinner"></div>Extracting action items…</div>');
  const notes = document.getElementById('room-notes').value;
  const msgs = Array.from(document.querySelectorAll('#room-chat-msgs .msg-content')).map(el => el.textContent).join('\n');
  const content = notes + '\n' + msgs;
  try {
    const data = await API.post('/ai/action-items', { content, meeting_id: currentMeetingId });
    const items = data.action_items || [];
    const priorityColor = { high: 'var(--danger)', medium: 'var(--warning)', low: 'var(--success)' };
    const html = items.map((it, i) => `
      <div class="action-item-row">
        <span style="color:${priorityColor[it.priority]||'var(--accent2)'}">●</span>
        <div>
          <div style="font-size:0.82rem;font-weight:600">${it.task}</div>
          <div style="font-size:0.75rem;color:var(--text-muted)">👤 ${it.assignee} &nbsp;|&nbsp; 📅 ${it.deadline}</div>
        </div>
      </div>`).join('');
    setAIResult(`<div class="ai-result-section"><h5>✅ Action Items (${items.length})</h5>${html || '<p style="color:var(--text-muted)">No action items found</p>'}</div>`);
  } catch (e) {
    setAIResult(`<p style="color:var(--danger)">${e.message}</p>`);
  }
}

async function generateSmartNotes() {
  const notes = document.getElementById('room-notes').value;
  const msgs = Array.from(document.querySelectorAll('#room-chat-msgs .msg-content')).map(el => el.textContent).join('\n');
  if (!notes && !msgs) { showToast('No content to summarize', 'error'); return; }
  showToast('Generating smart notes…', 'info');
  try {
    const data = await API.post('/ai/smart-notes', { content: notes + '\n' + msgs });
    document.getElementById('room-notes').value = data.notes;
    showToast('Smart notes generated!', 'success');
  } catch (e) {
    showToast(e.message, 'error');
  }
}

let isTranscribing = false;
let recognition = null;

function startTranscription() {
  if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
    setAIResult('<p style="color:var(--danger)">Speech recognition not supported in this browser</p>');
    return;
  }
  if (isTranscribing) {
    isTranscribing = false;
    if (recognition) recognition.stop();
    setAIResult('<p style="color:var(--text-muted)">Transcription stopped</p>');
    return;
  }
  isTranscribing = true;
  setAIResult('<div class="ai-loading"><div class="spinner"></div>🎙 Listening… (click again to stop)</div>');
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  recognition = new SR();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = 'en-US';
  let finalText = '';
  recognition.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) finalText += e.results[i][0].transcript + ' ';
      else interim += e.results[i][0].transcript;
    }
    setAIResult(`<div class="ai-result-section"><h5>🎙 Transcript</h5><pre>${finalText}<span style="color:var(--text-muted)">${interim}</span></pre></div>`);
    if (finalText) document.getElementById('room-notes').value = finalText;
  };
  recognition.onerror = () => { isTranscribing = false; };
  recognition.start();
}

function setAIResult(html) {
  document.getElementById('ai-result-area').innerHTML = html;
}

// ── AI Chat Page ──────────────────────────────────────────────────────────────

async function sendAIChat() {
  const input = document.getElementById('ai-chat-input');
  const message = input.value.trim();
  if (!message) return;
  input.value = '';
  appendAIChatMsg('user', message);
  aiChatHistory.push({ role: 'user', content: message });

  const loadingId = 'ai-loading-' + Date.now();
  appendAIChatMsg('ai', '<div class="ai-loading"><div class="spinner"></div>Thinking…</div>', loadingId);

  try {
    const data = await API.post('/ai/chat', { message, history: aiChatHistory });
    document.getElementById(loadingId)?.remove();
    appendAIChatMsg('ai', data.reply);
    aiChatHistory.push({ role: 'assistant', content: data.reply });
  } catch (e) {
    document.getElementById(loadingId)?.remove();
    appendAIChatMsg('ai', 'Sorry, I encountered an error. Please try again.');
  }
}

function appendAIChatMsg(role, content, id = '') {
  const container = document.getElementById('ai-chat-messages');
  const avatar = role === 'ai' ? '🤖' : currentUser.name[0].toUpperCase();
  container.insertAdjacentHTML('beforeend', `
    <div class="chat-msg ${role}" ${id ? `id="${id}"` : ''}>
      <div class="msg-avatar">${avatar}</div>
      <div class="msg-bubble">${content}</div>
    </div>`);
  container.scrollTop = container.scrollHeight;
}

function sendQuickMessage(msg) {
  document.getElementById('ai-chat-input').value = msg;
  sendAIChat();
}

function handleChatKey(e) {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendAIChat(); }
}
