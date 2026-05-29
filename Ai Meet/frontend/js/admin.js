async function loadAdminPanel() {
  await Promise.all([loadAdminStats(), loadAdminUsers(), loadAdminMeetings()]);
}

async function loadAdminStats() {
  try {
    const data = await API.get('/admin/stats');
    const grid = document.getElementById('admin-stats-grid');
    grid.innerHTML = [
      { icon: '👥', label: 'Total Users', value: data.total_users },
      { icon: '📅', label: 'Total Meetings', value: data.total_meetings },
      { icon: '🟢', label: 'Active Now', value: data.active_meetings },
      { icon: '✅', label: 'Completed', value: data.ended_meetings },
      { icon: '🗓', label: 'Scheduled', value: data.scheduled_meetings },
    ].map(s => `<div class="stat-card">
      <div class="stat-icon">${s.icon}</div>
      <div class="stat-value">${s.value}</div>
      <div class="stat-label">${s.label}</div>
    </div>`).join('');
  } catch {}
}

async function loadAdminUsers() {
  try {
    const data = await API.get('/admin/users');
    const tbody = document.getElementById('users-tbody');
    tbody.innerHTML = (data.users || []).map(u => `
      <tr>
        <td>${u.name}</td>
        <td>${u.email}</td>
        <td><span class="role-badge role-${u.role}">${u.role}</span></td>
        <td>${u.department || '-'}</td>
        <td><span class="${u.is_active ? 'status-on' : 'status-off'}">${u.is_active ? '● Active' : '● Inactive'}</span></td>
        <td style="display:flex;gap:6px">
          ${u.role !== 'admin' ? `<button class="btn-sm" onclick="toggleUserRole('${u._id}','${u.role}')">Switch Role</button>` : ''}
          <button class="btn-sm" onclick="toggleUserActive('${u._id}',${u.is_active})">${u.is_active ? 'Disable' : 'Enable'}</button>
          ${u._id !== currentUser._id ? `<button class="btn-delete" onclick="adminDeleteUser('${u._id}')">🗑</button>` : ''}
        </td>
      </tr>`).join('');
  } catch {}
}

async function loadAdminMeetings() {
  try {
    const data = await API.get('/admin/meetings');
    const tbody = document.getElementById('admin-meetings-tbody');
    tbody.innerHTML = (data.meetings || []).map(m => {
      const dt = new Date(m.scheduled_at);
      const badgeClass = { active: 'badge-active', scheduled: 'badge-scheduled', ended: 'badge-ended' }[m.status] || 'badge-scheduled';
      return `<tr>
        <td>${m.title}</td>
        <td>${m.host_name}</td>
        <td>${dt.toLocaleDateString()} ${dt.toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'})}</td>
        <td><span class="badge ${badgeClass}">${m.status}</span></td>
        <td>${(m.participants || []).length}</td>
      </tr>`;
    }).join('');
  } catch {}
}

async function toggleUserRole(userId, currentRole) {
  const newRole = currentRole === 'admin' ? 'user' : 'admin';
  try {
    await API.put(`/admin/users/${userId}`, { role: newRole });
    showToast('Role updated', 'success');
    loadAdminUsers();
  } catch (e) { showToast(e.message, 'error'); }
}

async function toggleUserActive(userId, isActive) {
  try {
    await API.put(`/admin/users/${userId}`, { is_active: !isActive });
    showToast('User status updated', 'success');
    loadAdminUsers();
  } catch (e) { showToast(e.message, 'error'); }
}

async function adminDeleteUser(userId) {
  if (!confirm('Delete this user?')) return;
  try {
    await API.delete(`/admin/users/${userId}`);
    showToast('User deleted', 'info');
    loadAdminUsers();
  } catch (e) { showToast(e.message, 'error'); }
}

function switchAdminTab(tab) {
  document.querySelectorAll('.admin-tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.admin-tab-content').forEach(c => c.classList.remove('active'));
  document.querySelector(`.admin-tab[onclick*="${tab}"]`).classList.add('active');
  document.getElementById(`admin-tab-${tab}`).classList.add('active');
}
