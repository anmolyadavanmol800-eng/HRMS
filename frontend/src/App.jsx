import BrandMark from './components/BrandMark.jsx';
import React, { useCallback, useEffect, useState } from 'react';
import { Routes, Route, Navigate, NavLink, useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, Users, MapPin, Wallet, Target, Settings as SettingsIcon, LogOut, Sun, Moon, Menu, X,
  CalendarDays, ShieldCheck, KeyRound, UserMinus, Trophy,
} from 'lucide-react';
import api from './api';
import Login, { ResetPassword, ForcePasswordChange } from './pages/Login';
import Dashboard from './pages/Dashboard';
import Employees from './pages/Employees';
import Attendance from './pages/Attendance';
import Payroll from './pages/Payroll';
import Leads from './pages/Leads';
import HrCases from './pages/HrCases';
import Targets from './pages/Targets';
import { LeavePage } from './pages/Modules';
import Audit from './pages/Audit';
import SettingsPage from './pages/Settings';
import Profile from './pages/Profile';

const ALL = ['EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN'];
const STAFF = ['MANAGER', 'HR_ADMIN', 'SUPER_ADMIN'];
const ADMIN = ['HR_ADMIN', 'SUPER_ADMIN'];

const LINKS = [
  { name: 'Dashboard', path: '/', Icon: LayoutDashboard, roles: ALL },
  { name: 'Attendance', path: '/attendance', Icon: MapPin, roles: ALL },
  { name: 'Leave', path: '/leave', Icon: CalendarDays, roles: ALL },
  { name: 'Payroll', path: '/payroll', Icon: Wallet, roles: ALL },
  { name: 'Employees', path: '/employees', Icon: Users, roles: STAFF },
  { name: 'CRM Leads', path: '/leads', Icon: Target, roles: ALL },
  { name: 'Exit & discipline', path: '/hr-cases', Icon: UserMinus, roles: ALL },
  { name: 'Targets', path: '/targets', Icon: Trophy, roles: ADMIN },
  { name: 'Audit log', path: '/audit', Icon: ShieldCheck, roles: ADMIN },
  { name: 'Settings', path: '/settings', Icon: SettingsIcon, roles: ADMIN },
  { name: 'My profile', path: '/profile', Icon: KeyRound, roles: ALL },
];

function onBrand(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  if (Number.isNaN(n)) return '#ffffff';
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? '#1a1a1a' : '#ffffff';
}

const DEFAULT_BRANDING = { companyName: 'Good Credit Finance', tagline: 'Good Advisor · Good Trust · Good Service', brandColor: '#e5a700', logo: '/logo.jpg', demoMode: false };

function readStoredUser() {
  try {
    return JSON.parse(localStorage.getItem('pf_user') || 'null');
  } catch {
    return null;
  }
}

export default function App() {
  const navigate = useNavigate();
  const [token, setToken] = useState(localStorage.getItem('pf_token'));
  const [user, setUser] = useState(readStoredUser);
  const [dark, setDark] = useState(localStorage.getItem('pf_theme') === 'dark');
  const [menuOpen, setMenuOpen] = useState(false);
  const [branding, setBranding] = useState(DEFAULT_BRANDING);

  const loadBranding = useCallback(() => {
    api.get('/public/branding').then((res) => setBranding({ ...DEFAULT_BRANDING, ...res.data })).catch(() => { });
  }, []);

  useEffect(() => {
    loadBranding();
    window.addEventListener('pf-branding-changed', loadBranding);
    return () => window.removeEventListener('pf-branding-changed', loadBranding);
  }, [loadBranding]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('pf_theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    document.documentElement.style.setProperty('--brand', branding.brandColor);
    document.documentElement.style.setProperty('--on-brand', onBrand(branding.brandColor));
    document.title = `${branding.companyName} - ${branding.tagline}`;
  }, [branding]);

  function signIn(newToken, newUser) {
    localStorage.setItem('pf_token', newToken);
    localStorage.setItem('pf_user', JSON.stringify(newUser));
    setToken(newToken);
    setUser(newUser);
    setBranding((b) => ({ ...b, needsSetup: false }));
  }

  function signOut() {
    localStorage.removeItem('pf_token');
    localStorage.removeItem('pf_user');
    setToken(null);
    setUser(null);
    navigate('/');
  }

  if (!token || !user) {
    return window.location.pathname === '/reset-password' ? (
      <ResetPassword branding={branding} />
    ) : (
      <Login branding={branding} onLogin={signIn} />
    );
  }

  if (user.mustChangePassword) {
    return <ForcePasswordChange branding={branding} onDone={signIn} onCancel={signOut} />;
  }

  const role = user.role || 'EMPLOYEE';
  const links = LINKS.filter((l) => l.roles.includes(role));

  return (
    <div className="app-shell">
      <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
        <div className="brand">
          <BrandMark branding={branding} />
          <div>
            <b>{branding.companyName}</b>
            <small>{branding.tagline}</small>
          </div>
          <button className="mobile-close" onClick={() => setMenuOpen(false)}><X /></button>
        </div>
        <div className="workspace">WORKSPACE</div>
        <nav>
          {links.map(({ name, path, Icon }) => (
            <NavLink key={path} to={path} end onClick={() => setMenuOpen(false)} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              <Icon size={18} />
              <span>{name}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="user-mini">
            <div className="avatar">{user.name?.[0] || 'U'}</div>
            <div>
              <b>{user.name}</b>
              <small>{role.replace('_', ' ')}</small>
            </div>
          </div>
          <button className="nav-link logout" onClick={signOut}><LogOut size={18} /> Sign out</button>
        </div>
      </aside>
      {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} />}

      <main className="main">
        <header className="topbar">
          <button className="icon-btn mobile-menu" onClick={() => setMenuOpen(true)}><Menu /></button>
          <div>
            <span className="muted">Workspace / </span>
            <b>{role.replace('_', ' ')}</b>
          </div>
          <div className="top-actions">
            <span className="date-label">
              {new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}
            </span>
            <button className="icon-btn" onClick={() => setDark(!dark)} title="Toggle theme">
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <NavLink to="/profile" className="avatar" title="My profile">{user.name?.[0] || 'U'}</NavLink>
            <button className="icon-btn" onClick={signOut} title="Log out" aria-label="Log out"><LogOut size={18} /></button>
          </div>
        </header>

        <div className="page">
          <Routes>
            <Route path="/" element={<Dashboard user={user} role={role} />} />
            <Route path="/attendance" element={<Attendance role={role} />} />
            <Route path="/leave" element={<LeavePage role={role} />} />
            <Route path="/payroll" element={<Payroll role={role} />} />
            <Route path="/employees" element={STAFF.includes(role) ? <Employees role={role} /> : <Navigate to="/" replace />} />
            <Route path="/leads" element={<Leads role={role} />} />
            <Route path="/targets" element={ADMIN.includes(role) ? <Targets /> : <Navigate to="/" replace />} />
            <Route path="/hr-cases" element={<HrCases role={role} />} />
            <Route path="/audit" element={ADMIN.includes(role) ? <Audit /> : <Navigate to="/" replace />} />
            <Route path="/settings" element={ADMIN.includes(role) ? <SettingsPage /> : <Navigate to="/" replace />} />
            <Route path="/profile" element={<Profile user={user} onPasswordChanged={signIn} onLogout={signOut} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </main>
    </div>
  );
}
