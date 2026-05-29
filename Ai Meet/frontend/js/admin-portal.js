// ── Admin Portal ──────────────────────────────────────────────────────────────

function initAdminPortal() {
  showScreen('admin-portal');
  renderAdminSidebar();
  switchAdminPortalTab('overview');
}

function renderAdminSidebar() {
  const initial = currentUser.name ? currentUser.name[0].toUpperCase() : 'A';
  const el = document.getElementById('ap-user-card');
  if (el) {
    el.innerHTML = `
      <div class="ap-avatar">${initial}</div>
      <div>
        <div class="ap-name">${currentUser.name}</div>
        <div class="ap-role">⚡ Super Admin</div>
      </div>`;
  }
}

async function switchAdminPortalTab(tab) {
  document.querySelectorAll('.ap-nav-item').forEach(n => n.classList.remove('active'));
  document.querySelectorAll('.ap-page').forEach(p => p.classList.remove('active'));
  const navEl = document.querySelector(`.ap-nav-item[data-tab="${tab}"]`);
  if (navEl) navEl.classList.add('active');
  const pageEl = document.getElementById(`ap-page-${tab}`);
  if (pageEl) pageEl.classList.add('active');

  switch (tab) {
    case 'overview':  await loadPortalOverview(); break;
    case 'users':     await loadPortalUsers(); break;
    case 'meetings':  await loadPortalMeetings(); break;
  }
}

// ── Overview ──────────────────────────────────────────────────────────────────
async function loadPortalOverview() {
  try {
    const s = await API.get('/admin/stats');
    const cards = [
      { icon: '👥', label: 'Total Users',      value: s.total_users,      color: '#6c63ff' },
      { icon: '📅', label: 'Total Meetings',   value: s.total_meetings,   color: '#10b981' },
      { icon: '🟢', label: 'Active Now',        value: s.active_meetings,  color: '#f59e0b' },
      { icon: '✅', label: 'Completed',         value: s.ended_meetings,   color: '#3b82f6' },
      { icon: '🗓', label: 'Scheduled',         value: s.scheduled_meetings, color: '#ec4899' },
    ];
    document.getElementById('ap-stats').innerHTML = cards.map(c => `
      <div class="ap-stat-card" style="--ac:${c.color}">
        <div class="ap-stat-icon">${c.icon}</div>
        <div class="ap-stat-value">${c.value}</div>
        <div class="ap-stat-label">${c.label}</div>
      </div>`).join('');
  } catch(e) { console.error(e); }

  try {
    const data = await API.get('/admin/meetings');
    const recent = (data.meetings || []).slice(0, 8);
    document.getElementById('ap-recent-meetings').innerHTML = recent.map(m => {
      const dt = new Date(m.scheduled_at);
      const badge = { active:'badge-active', scheduled:'badge-scheduled', ended:'badge-ended' }[m.status] || 'badge-scheduled';
      return `<div class="ap-list-row">
        <div class="ap-list-main">
          <div class="ap-list-title">${m.title}</div>
          <div class="ap-list-sub">Host: ${m.host_name} · ${dt.toLocaleDateString()}</div>
        </div>
        <span class="badge ${badge}">${m.status}</span>
      </div>`;
    }).join('') || '<p class="ap-empty">No meetings yet.</p>';
  } catch(e) { console.error(e); }
}

// ── Users ──────────────────────────────────────────────────────────────────────
async function loadPortalUsers() {
  try {
    const data = await API.get('/admin/users');
    const tbody = document.getElementById('ap-users-tbody');
    tbody.innerHTML = (data.users || []).map(u => `
      <tr>
        <td>
          <div style="display:flex;align-items:center;gap:10px">
            <div class="ap-table-avatar">${u.name[0].toUpperCase()}</div>
            <div>
              <div style="font-weight:600;color:var(--text-primary)">${u.name}</div>
              <div style="font-size:0.75rem;color:var(--text-muted)">${u.created_at ? new Date(u.created_at).toLocaleDateString() : '-'}</div>
            </div>
          </div>
        </td>
        <td>${u.email}</td>
        <td><span class="role-badge role-${u.role}">${u.role}</span>${u.admin ? ' <span class="ap-admin-flag">admin:true</span>' : ''}</td>
        <td>${u.department || '—'}</td>
        <td><span class="${u.is_active ? 'status-on' : 'status-off'}">${u.is_active ? '● Active' : '● Inactive'}</span></td>
        <td>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${u._id !== currentUser._id ? `
              <button class="btn-sm" onclick="apToggleAdmin('${u._id}', ${!!u.admin})">${u.admin ? '🔓 Remove Admin' : '🛡 Make Admin'}</button>
              <button class="btn-sm" onclick="apToggleActive('${u._id}', ${u.is_active})">${u.is_active ? 'Disable' : 'Enable'}</button>
              <button class="btn-delete" onclick="apDeleteUser('${u._id}')">🗑</button>
            ` : '<span style="color:var(--text-muted);font-size:0.78rem">You</span>'}
          </div>
        </td>
      </tr>`).join('');
  } catch(e) { showToast('Failed to load users', 'error'); }
}

async function apToggleAdmin(userId, isAdmin) {
  try {
    const newAdmin = !isAdmin;
    const newRole  = newAdmin ? 'admin' : 'user';
    await API.put(`/admin/users/${userId}`, { role: newRole, admin: newAdmin });
    showToast(`User ${newAdmin ? 'granted' : 'revoked'} admin access`, 'success');
    loadPortalUsers();
  } catch(e) { showToast(e.message, 'error'); }
}

async function apToggleActive(userId, isActive) {
  try {
    await API.put(`/admin/users/${userId}`, { is_active: !isActive });
    showToast('User status updated', 'success');
    loadPortalUsers();
  } catch(e) { showToast(e.message, 'error'); }
}

async function apDeleteUser(userId) {
  if (!confirm('Permanently delete this user?')) return;
  try {
    await API.delete(`/admin/users/${userId}`);
    showToast('User deleted', 'info');
    loadPortalUsers();
  } catch(e) { showToast(e.message, 'error'); }
}

// Search filter
function apFilterUsers() {
  const q = document.getElementById('ap-user-search').value.toLowerCase();
  document.querySelectorAll('#ap-users-tbody tr').forEach(row => {
    row.style.display = row.textContent.toLowerCase().includes(q) ? '' : 'none';
  });
}

// ── Meetings ─────────────────────────────────────────────────────────────────
async function loadPortalMeetings() {
  try {
    const data = await API.get('/admin/meetings');
    const tbody = document.getElementById('ap-meetings-tbody');
    tbody.innerHTML = (data.meetings || []).map(m => {
      const dt = new Date(m.scheduled_at);
      const badge = { active:'badge-active', scheduled:'badge-scheduled', ended:'badge-ended' }[m.status] || 'badge-scheduled';
      return `<tr>
        <td style="font-weight:600;color:var(--text-primary)">${m.title}</td>
        <td>${m.host_name}</td>
        <td>${dt.toLocaleDateString()} ${dt.toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'})}</td>
        <td><span class="badge ${badge}">${m.status}</span></td>
        <td>${(m.participants||[]).length} participant${(m.participants||[]).length !== 1 ? 's' : ''}</td>
        <td>${m.duration || 60} min</td>
      </tr>`;
    }).join('') || `<tr><td colspan="6" class="ap-empty">No meetings found.</td></tr>`;
  } catch(e) { showToast('Failed to load meetings', 'error'); }
}

function apFilterMeetings() {
  const q = document.getElementById('ap-meeting-search').value.toLowerCase();
  document.querySelectorAll('#ap-meetings-tbody tr').forEach(row => {
    row.style.display = row.textContent.toLowerCase().includes(q) ? '' : 'none';
  });
}

// ── Go to User Portal ─────────────────────────────────────────────────────────
function apGoToUserPortal() {
  initApp();
}
