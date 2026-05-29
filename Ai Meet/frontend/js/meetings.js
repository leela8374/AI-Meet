let allMeetings = [];

async function loadMeetings() {
  try {
    const data = await API.get('/meetings');
    allMeetings = data.meetings || [];
    renderMeetingsGrid(allMeetings);
    renderUpcoming(allMeetings);
  } catch (e) {
    showToast('Failed to load meetings', 'error');
  }
}

function renderMeetingsGrid(meetings) {
  const grid = document.getElementById('meetings-grid');
  if (!meetings.length) {
    const canSchedule = isAdminUser();
    grid.innerHTML = `<div class="empty-state"><div class="es-icon">📅</div><p>No meetings found</p>${canSchedule ? '<button class="btn-primary" onclick="showPage(\'schedule\')">➕ Schedule Meeting</button>' : '<p style="color:var(--text-muted);font-size:0.82rem">Meetings scheduled by admin will appear here.</p>'}</div>`;
    return;
  }
  grid.innerHTML = meetings.map(m => meetingCard(m)).join('');
}

function meetingCard(m) {
  const dt = new Date(m.scheduled_at);
  const dateStr = dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const timeStr = dt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  const isAdmin = isAdminUser();
  const isHost  = m.host_id === currentUser._id;
  const tags = (m.tags || []).map(t => `<span class="tag">${t}</span>`).join('');
  const badgeClass = { active: 'badge-active', scheduled: 'badge-scheduled', ended: 'badge-ended' }[m.status] || 'badge-scheduled';

  // Actions: users can only Join (and only if not ended)
  let actions = '';
  if (m.status !== 'ended') {
    actions += `<button class="btn-join" onclick="joinMeeting('${m.meeting_id}')">&#9654; Join</button>`;
  }
  // Only admin sees Edit and Delete
  if (isAdmin && m.status !== 'ended') {
    actions += `<button class="btn-sm" onclick="openEditMeeting('${m.meeting_id}')">&#9998; Edit</button>`;
  }
  if (m.summary) {
    actions += `<button class="btn-sm" onclick="viewSummary('${m.meeting_id}')">&#128203; Summary</button>`;
  }
  if (isAdmin) {
    actions += `<button class="btn-delete" onclick="deleteMeeting('${m.meeting_id}')">&#128465;</button>`;
  }

  return `<div class="meeting-card" id="mc-${m.meeting_id}">
    <div class="meeting-card-header">
      <div class="meeting-title">${m.title}</div>
      <span class="badge ${badgeClass}">${m.status}</span>
    </div>
    <div class="meeting-meta">
      <span>📅 ${dateStr} at ${timeStr}</span>
      <span>⏱ ${m.duration} min &nbsp;|&nbsp; 👤 ${m.host_name}</span>
      <span>🆔 ${m.meeting_id}</span>
      ${m.description ? `<span>📝 ${m.description.substring(0,80)}${m.description.length>80?'…':''}</span>` : ''}
    </div>
    ${tags ? `<div class="meeting-tags">${tags}</div>` : ''}
    <div class="meeting-actions">${actions}</div>
  </div>`;
}

function renderUpcoming(meetings) {
  const list = document.getElementById('upcoming-list');
  const upcoming = meetings.filter(m => m.status !== 'ended').slice(0, 5);
  if (!upcoming.length) {
    list.innerHTML = '<p style="color:var(--text-muted);font-size:0.83rem;padding:10px 0">No upcoming meetings</p>';
    return;
  }
  list.innerHTML = upcoming.map(m => {
    const dt = new Date(m.scheduled_at);
    return `<div class="meeting-compact-item" onclick="joinMeeting('${m.meeting_id}')">
      <div class="mci-dot ${m.status}"></div>
      <div class="mci-info">
        <div class="mci-title">${m.title}</div>
        <div class="mci-time">${dt.toLocaleDateString()} ${dt.toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'})}</div>
      </div>
      <button class="mci-join" onclick="event.stopPropagation();joinMeeting('${m.meeting_id}')">Join</button>
    </div>`;
  }).join('');
}

function filterMeetings() {
  const q = document.getElementById('meeting-search').value.toLowerCase();
  const f = document.getElementById('meeting-filter').value;
  const filtered = allMeetings.filter(m => {
    const matchQ = !q || m.title.toLowerCase().includes(q) || m.meeting_id.includes(q);
    const matchF = f === 'all' || m.status === f;
    return matchQ && matchF;
  });
  renderMeetingsGrid(filtered);
}

async function handleScheduleMeeting(e) {
  e.preventDefault();
  const tags = document.getElementById('meet-tags').value.split(',').map(t => t.trim()).filter(Boolean);
  try {
    const data = await API.post('/meetings', {
      title: document.getElementById('meet-title').value,
      description: document.getElementById('meet-desc').value,
      scheduled_at: document.getElementById('meet-datetime').value,
      duration: parseInt(document.getElementById('meet-duration').value),
      type: document.getElementById('meet-type').value,
      agenda: document.getElementById('meet-agenda').value,
      tags
    });
    showToast('Meeting scheduled! ID: ' + data.meeting.meeting_id, 'success');
    document.getElementById('schedule-form').reset();
    await loadMeetings();
    showPage('meetings');
  } catch (e) {
    showToast(e.message, 'error');
  }
}

async function deleteMeeting(id) {
  if (!confirm('Delete this meeting?')) return;
  try {
    await API.delete(`/meetings/${id}/delete`);
    showToast('Meeting deleted', 'info');
    await loadMeetings();
  } catch (e) {
    showToast(e.message, 'error');
  }
}

function joinMeeting(meetingId) {
  startMeetingRoom(meetingId);
}

function openJoinModal() {
  document.getElementById('join-modal').classList.add('active');
  document.getElementById('modal-overlay').classList.add('active');
}

function closeModal() {
  document.querySelectorAll('.modal').forEach(m => m.classList.remove('active'));
  document.getElementById('modal-overlay').classList.remove('active');
}

function joinMeetingById() {
  const id = document.getElementById('join-meeting-id').value.trim();
  if (!id) { showToast('Enter a meeting ID', 'error'); return; }
  closeModal();
  startMeetingRoom(id);
}

function viewSummary(meetingId) {
  const m = allMeetings.find(x => x.meeting_id === meetingId);
  if (!m || !m.summary) return;
  alert('Meeting Summary:\n\n' + m.summary);
}

function openEditMeeting(meetingId) {
  const m = allMeetings.find(x => x.meeting_id === meetingId);
  if (!m) return;
  document.getElementById('meet-title').value = m.title;
  document.getElementById('meet-desc').value = m.description || '';
  document.getElementById('meet-agenda').value = m.agenda || '';
  document.getElementById('meet-tags').value = (m.tags || []).join(', ');
  showPage('schedule');
}

async function generateAIAgenda() {
  const title = document.getElementById('meet-title').value;
  const desc = document.getElementById('meet-desc').value;
  const duration = document.getElementById('meet-duration').value;
  if (!title) { showToast('Enter a meeting title first', 'error'); return; }
  showToast('Generating AI agenda…', 'info');
  try {
    const data = await API.post('/ai/agenda', { title, description: desc, duration: parseInt(duration) });
    document.getElementById('meet-agenda').value = data.agenda;
  } catch (e) {
    showToast(e.message, 'error');
  }
}
