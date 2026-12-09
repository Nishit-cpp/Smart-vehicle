/* ==========================================================================
   Landing & Auth Page Logic (/)
   ========================================================================== */

(function () {
  const { apiRequest, showToast, setButtonLoading } = window.SVQR;

  const tabLogin = document.getElementById('tabLogin');
  const tabRegister = document.getElementById('tabRegister');
  const loginForm = document.getElementById('loginForm');
  const registerForm = document.getElementById('registerForm');
  const globalAlert = document.getElementById('authGlobalAlert');
  const navDashBtn = document.getElementById('navDashBtn');
  const fillDemoBtn = document.getElementById('fillDemoBtn');

  function clearErrors() {
    globalAlert.classList.remove('is-visible');
    globalAlert.textContent = '';
    document.querySelectorAll('.field-error').forEach((el) => (el.textContent = ''));
    document.querySelectorAll('.input.is-invalid').forEach((el) => el.classList.remove('is-invalid'));
  }

  function showGlobalError(msg) {
    globalAlert.textContent = msg;
    globalAlert.classList.add('is-visible');
  }

  function setFieldError(inputId, errId, msg) {
    const input = document.getElementById(inputId);
    const err = document.getElementById(errId);
    if (input) input.classList.add('is-invalid');
    if (err) err.textContent = msg;
  }

  function switchTab(mode) {
    clearErrors();
    const isLogin = mode === 'login';
    tabLogin.classList.toggle('is-active', isLogin);
    tabRegister.classList.toggle('is-active', !isLogin);
    tabLogin.setAttribute('aria-selected', String(isLogin));
    tabRegister.setAttribute('aria-selected', String(!isLogin));
    loginForm.style.display = isLogin ? 'block' : 'none';
    registerForm.style.display = isLogin ? 'none' : 'block';
  }

  tabLogin.addEventListener('click', () => switchTab('login'));
  tabRegister.addEventListener('click', () => switchTab('register'));

  fillDemoBtn.addEventListener('click', () => {
    switchTab('login');
    document.getElementById('loginEmail').value = 'demo@retroqr.io';
    document.getElementById('loginPassword').value = 'demo1234';
    showToast('Demo owner credentials loaded.', 'amber');
  });

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors();

    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;
    let hasError = false;

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setFieldError('loginEmail', 'errLoginEmail', 'Enter a valid email address.');
      hasError = true;
    }
    if (!password) {
      setFieldError('loginPassword', 'errLoginPassword', 'Enter your password.');
      hasError = true;
    }
    if (hasError) return;

    const btn = document.getElementById('loginSubmitBtn');
    setButtonLoading(btn, true, 'AUTHENTICATING...');
    try {
      await apiRequest('/api/auth/login', {
        method: 'POST',
        body: { email, password }
      });
      showToast('Session authenticated. Opening console...', 'success');
      window.location.href = '/dashboard';
    } catch (err) {
      showGlobalError(err.message);
      setButtonLoading(btn, false);
    }
  });

  registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors();

    const fullName = document.getElementById('regName').value.trim();
    const email = document.getElementById('regEmail').value.trim();
    const password = document.getElementById('regPassword').value;
    let hasError = false;

    if (fullName.length < 2) {
      setFieldError('regName', 'errRegName', 'Enter at least 2 characters.');
      hasError = true;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setFieldError('regEmail', 'errRegEmail', 'Enter a valid email address.');
      hasError = true;
    }
    if (password.length < 6) {
      setFieldError('regPassword', 'errRegPassword', 'Password must be at least 6 characters.');
      hasError = true;
    }
    if (hasError) return;

    const btn = document.getElementById('registerSubmitBtn');
    setButtonLoading(btn, true, 'CREATING ACCOUNT...');
    try {
      await apiRequest('/api/auth/register', {
        method: 'POST',
        body: { full_name: fullName, email, password }
      });
      showToast('Owner account created. Redirecting...', 'success');
      window.location.href = '/dashboard';
    } catch (err) {
      if (err.field === 'full_name') setFieldError('regName', 'errRegName', err.message);
      else if (err.field === 'email') setFieldError('regEmail', 'errRegEmail', err.message);
      else if (err.field === 'password') setFieldError('regPassword', 'errRegPassword', err.message);
      else showGlobalError(err.message);
      setButtonLoading(btn, false);
    }
  });

  // Check if already logged in
  apiRequest('/api/auth/me')
    .then(() => {
      navDashBtn.style.display = 'inline-flex';
    })
    .catch(() => {
      // Not signed in
    });

  // Staggered GSAP entrance for spec cards
  if (window.gsap) {
    gsap.from('.spec-card', {
      y: 16,
      opacity: 0,
      duration: 0.45,
      stagger: 0.08,
      ease: 'power3.out',
      clearProps: 'transform,opacity'
    });
  }
})();
