import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, RequireAuth } from './auth';
import { Shell } from './components/Shell';
import { LoginPage } from './pages/LoginPage';
import { OverviewPage } from './pages/OverviewPage';
import { ProvincePage } from './pages/ProvincePage';
import { AuditPage } from './pages/AuditPage';
import VoterPortal from '../../voter-portal/src/App';

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
        <Routes>
          <Route path="/" element={<Navigate to="/polling" replace />} />
          <Route path="/polling/*" element={<VoterPortal />} />
          <Route path="/login" element={<LoginPage />} />
          <Route
            element={
              <RequireAuth>
                <Shell />
              </RequireAuth>
            }
          >
            <Route path="/overview" element={<OverviewPage />} />
            <Route path="/provinces/:province" element={<ProvincePage />} />
            <Route path="/audit" element={<AuditPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/polling" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
