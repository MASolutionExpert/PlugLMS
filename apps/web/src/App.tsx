import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './AuthContext';
import LoginPage from './pages/LoginPage';
import AdminLayout from './layouts/AdminLayout';
import ParticipantLayout from './layouts/ParticipantLayout';
import UsersPage from './pages/UsersPage';
import CoursesPage from './pages/CoursesPage';
import SettingsPage from './pages/SettingsPage';
import RolesPage from './pages/RolesPage';
import ParticipantHome from './pages/ParticipantHome';
import { Spin } from 'antd';

export default function App() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh' }}>
        <Spin size="large" />
      </div>
    );
  }

  if (!user) return <LoginPage />;

  const isAdmin = user.roles.includes('SUPER_ADMIN') || user.roles.includes('ADMIN');
  const isParticipant = user.roles.includes('PARTICIPANT');

  if (isAdmin) {
    return (
      <Routes>
        <Route path="/" element={<AdminLayout />}>
          <Route index element={<Navigate to="/users" replace />} />
          <Route path="users" element={<UsersPage />} />
          <Route path="courses" element={<CoursesPage />} />
          <Route path="roles" element={<RolesPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
      </Routes>
    );
  }

  if (isParticipant) {
    return (
      <Routes>
        <Route path="/" element={<ParticipantLayout />}>
          <Route index element={<ParticipantHome />} />
        </Route>
      </Routes>
    );
  }

  return <Navigate to="/login" replace />;
}
