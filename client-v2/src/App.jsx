import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { TeamsProvider } from './lib/teams.jsx';
import { Toasts } from './components/ui.jsx';
import Home from './pages/Home.jsx';
import TeamPicker from './pages/team/TeamPicker.jsx';
import TeamPortal from './pages/team/TeamPortal.jsx';
import AdminPortal from './pages/admin/AdminPortal.jsx';

export default function App() {
    return (
        <BrowserRouter>
            <TeamsProvider>
                <Routes>
                    <Route path="/" element={<Home />} />
                    <Route path="/team" element={<TeamPicker />} />
                    <Route path="/team/:slug" element={<TeamPortal />} />
                    <Route path="/admin/*" element={<AdminPortal />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
            </TeamsProvider>
            <Toasts />
        </BrowserRouter>
    );
}
