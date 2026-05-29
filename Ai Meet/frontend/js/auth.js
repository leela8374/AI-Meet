let currentUser = null;

function switchAuthTab(tab) {
  document.querySelectorAll('.auth-tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.auth-form').forEach(f => f.classList.remove('active'));
  document.getElementById(`tab-${tab}`).classList.add('active');
  document.getElementById(`${tab}-form`).classList.add('active');
}

async function handleLogin(e) {
  e.preventDefault();
  const btn = document.getElementById('login-btn');
  btn.disabled = true;
  btn.querySelector('.btn-text').textContent = 'Signing in…';
  try {
    const data = await API.post('/auth/login', {
      email: document.getElementById('login-email').value,
      password: document.getElementById('login-password').value
    }, false);
    localStorage.setItem('token', data.token);
    currentUser = data.user;
    // Route based on admin flag from MongoDB
    if (data.is_admin || currentUser.admin) {
      showToast('Welcome, Admin ' + currentUser.name + '! 🛡', 'success');
      initAdminPortal();
    } else {
      showToast('Welcome back, ' + currentUser.name + '!', 'success');
      initApp();
    }
  } catch (e) {
    showToast(e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.querySelector('.btn-text').textContent = 'Sign In';
  }
}

async function handleRegister(e) {
  e.preventDefault();
  const btn = document.getElementById('register-btn');
  btn.disabled = true;
  btn.querySelector('.btn-text').textContent = 'Creating…';
  try {
    const data = await API.post('/auth/register', {
      name: document.getElementById('reg-name').value,
      email: document.getElementById('reg-email').value,
      password: document.getElementById('reg-password').value,
      department: document.getElementById('reg-dept').value
    }, false);
    localStorage.setItem('token', data.token);
    currentUser = data.user;
    initApp();
    showToast('Account created! Welcome to AiMeet.', 'success');
  } catch (e) {
    showToast(e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.querySelector('.btn-text').textContent = 'Create Account';
  }
}

async function checkAuth() {
  const token = localStorage.getItem('token');
  if (!token) return false;
  try {
    const data = await API.get('/auth/me');
    currentUser = data.user;
    // Ensure admin field is boolean
    currentUser.admin = currentUser.admin === true || currentUser.role === 'admin';
    return true;
  } catch {
    localStorage.removeItem('token');
    return false;
  }
}

function handleLogout() {
  localStorage.removeItem('token');
  currentUser = null;
  showScreen('auth-screen');
  showToast('Signed out successfully', 'info');
}

function isAdminUser() {
  return currentUser && (currentUser.admin === true || currentUser.role === 'admin');
}
