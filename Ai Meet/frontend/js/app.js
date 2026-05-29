// ── App Entry Point ──────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
  const authed = await checkAuth();
  if (authed) {
    if (isAdminUser()) {
      initAdminPortal();
    } else {
      initApp();
    }
  } else {
    showScreen('auth-screen');
  }
  // Set default datetime
  const now = new Date();
  now.setMinutes(now.getMinutes() + 30);
  const dtInput = document.getElementById('meet-datetime');
  if (dtInput) dtInput.value = now.toISOString().slice(0, 16);
});

function initApp() {
  showScreen('main-screen');
  setupSidebarUser();
  // Hide Schedule nav for regular users — only admins can create meetings
  if (!isAdminUser()) {
    const schedNav = document.querySelector('.nav-item[data-page="schedule"]');
    if (schedNav) schedNav.style.display = 'none';
  }
  showPage('dashboard');
}

function setupSidebarUser() {
  const initial = currentUser.name ? currentUser.name[0].toUpperCase() : '?';
  const card = document.getElementById('sidebar-user-card');
  card.innerHTML = `<div class="user-profile-mini">
    <div class="upmi-avatar">${initial}</div>
    <div class="upmi-name">${currentUser.name}</div>
    <div class="upmi-role">${currentUser.role}</div>
  </div>`;
  const topAvatar = document.getElementById('topbar-avatar');
  topAvatar.textContent = initial;
}

function showScreen(screenId) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById(screenId).classList.add('active');
}

function showPage(pageId) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  const page = document.getElementById('page-' + pageId);
  if (page) page.classList.add('active');
  const nav = document.querySelector(`.nav-item[data-page="${pageId}"]`);
  if (nav) nav.classList.add('active');

  switch (pageId) {
    case 'dashboard': loadDashboard(); break;
    case 'meetings': loadMeetings(); break;
    case 'schedule':
      // Block regular users from accessing schedule page
      if (!isAdminUser()) { showToast('Only admins can schedule meetings', 'error'); showPage('meetings'); return; }
      const dt = document.getElementById('meet-datetime');
      if (dt && !dt.value) {
        const soon = new Date(); soon.setMinutes(soon.getMinutes()+30);
        dt.value = soon.toISOString().slice(0,16);
      }
      break;
    case 'admin': if (isAdminUser()) loadAdminPanel(); break;
    case 'profile': renderProfile(); break;
  }
}

async function loadDashboard() {
  const greet = document.getElementById('dash-greeting');
  const hour = new Date().getHours();
  const timeOfDay = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
  greet.textContent = `Good ${timeOfDay}, ${currentUser.name}!`;

  // Personal stats
  const statsGrid = document.getElementById('stats-grid');
  try {
    let statsData = [];
    if (currentUser.role === 'admin') {
      const s = await API.get('/admin/stats');
      statsData = [
        { icon: '👥', label: 'Total Users', value: s.total_users },
        { icon: '📅', label: 'All Meetings', value: s.total_meetings },
        { icon: '🟢', label: 'Active Now', value: s.active_meetings },
        { icon: '✅', label: 'Completed', value: s.ended_meetings },
      ];
    } else {
      statsData = [
        { icon: '📅', label: 'Meetings Hosted', value: currentUser.meetings_hosted || 0 },
        { icon: '👤', label: 'Meetings Joined', value: currentUser.meetings_attended || 0 },
        { icon: '🤖', label: 'AI Tools Used', value: '∞' },
        { icon: '⚡', label: 'Status', value: 'Active' },
      ];
    }
    statsGrid.innerHTML = statsData.map(s => `<div class="stat-card">
      <div class="stat-icon">${s.icon}</div>
      <div class="stat-value">${s.value}</div>
      <div class="stat-label">${s.label}</div>
    </div>`).join('');
  } catch {}

  await loadMeetings();

  // Activity
  const activity = document.getElementById('activity-list');
  const recent = allMeetings.slice(0, 5);
  activity.innerHTML = recent.map(m => {
    const dt = new Date(m.scheduled_at);
    const ago = timeAgo(dt);
    const icon = m.status === 'active' ? '🟢' : m.status === 'ended' ? '✅' : '📅';
    return `<div class="activity-item">
      <div class="activity-icon">${icon}</div>
      <div>
        <div class="activity-text">${m.status === 'active' ? 'Live' : m.status === 'ended' ? 'Ended' : 'Scheduled'}: ${m.title}</div>
        <div class="activity-time">${ago}</div>
      </div>
    </div>`;
  }).join('') || '<p style="color:var(--text-muted);font-size:0.83rem">No recent activity</p>';
}

function renderProfile() {
  const c = document.getElementById('profile-content');
  const initial = currentUser.name[0].toUpperCase();
  c.innerHTML = `
    <div class="profile-avatar-lg">${initial}</div>
    <h2 style="font-size:1.4rem;font-weight:700">${currentUser.name}</h2>
    <p style="color:var(--text-secondary);margin-bottom:20px">${currentUser.email}</p>
    <div style="display:grid;gap:12px;margin-bottom:24px">
      <div class="form-group"><label>Full Name</label><input type="text" id="prof-name" value="${currentUser.name}"/></div>
      <div class="form-group"><label>Department</label><input type="text" id="prof-dept" value="${currentUser.department||''}"/></div>
      <div class="form-group"><label>Role</label><input type="text" value="${currentUser.role}" disabled style="opacity:0.5"/></div>
      <div class="form-group"><label>Member Since</label><input type="text" value="${new Date(currentUser.created_at).toLocaleDateString()}" disabled style="opacity:0.5"/></div>
    </div>
    <div style="display:flex;gap:10px">
      <button class="btn-primary" onclick="saveProfile()">💾 Save Changes</button>
    </div>`;
}

async function saveProfile() {
  try {
    const name = document.getElementById('prof-name').value;
    const department = document.getElementById('prof-dept').value;
    await API.put('/users/profile', { name, department });
    currentUser.name = name;
    currentUser.department = department;
    setupSidebarUser();
    showToast('Profile updated!', 'success');
  } catch (e) { showToast(e.message, 'error'); }
}

function toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('open');
}

function showToast(msg, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  const icons = { success: '✅', error: '❌', info: 'ℹ' };
  toast.innerHTML = `<span>${icons[type]||'ℹ'}</span><span>${msg}</span>`;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
}

function timeAgo(date) {
  const diff = Date.now() - date.getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}
