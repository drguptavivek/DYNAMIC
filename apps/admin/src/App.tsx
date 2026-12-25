import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider } from "./lib/auth-context";
import ProtectedRoute from "./components/ProtectedRoute";
import Layout from "./components/Layout";
import LoginPage from "./pages/LoginPage";
import DashboardPage from "./pages/DashboardPage";
import SiteFormTotalsPage from "./pages/SiteFormTotalsPage";
import { useAuth } from "./lib/auth-context";
import UsersPage from "./pages/UsersPage";
import FieldWorkerHouseholdAssignmentPage from "./pages/FieldWorkerHouseholdAssignmentPage";
import SupervisorVillageAssignmentPage from "./pages/SupervisorVillageAssignmentPage";
import UfManagerPage from "./pages/UfManagerPage";
import MastersPage from "./pages/MastersPage";
import HouseholdsPage from "./pages/HouseholdsPage";
import HouseholdMembersPage from "./pages/HouseholdMembersPage";
import BhqDraftsPage from "./pages/BhqDraftsPage";
import FilledFormsPage from "./pages/FilledFormsPage";
import TasksPage from "./pages/TasksPage";
import DataQualityPage from "./pages/DataQualityPage";
import SyncLogsPage from "./pages/SyncLogsPage";
import EligibleWomenPage from "./pages/EligibleWomenPage";
import PregnantWomenPage from "./pages/PregnantWomenPage";
import ChildrenPage from "./pages/ChildrenPage";
import FormLanguageManagementPage from "./pages/FormLanguageManagementPage";
import FormDataExportPage from "./pages/FormDataExportPage";
import StudyHomePage from "./pages/StudyHomePage";
import TotpSetupPage from "./pages/TotpSetupPage";

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={<ProtectedRoute />}>
            <Route element={<Layout />}>
              <Route path="/dashboard" element={<DashboardEntry />} />
              <Route path="/staff-dashboard" element={<DashboardPage />} />
              <Route path="/security/totp-setup" element={<TotpSetupPage />} />
              <Route path="/users" element={<UsersPage />} />
              <Route path="/field-worker-household-assignment" element={<FieldWorkerHouseholdAssignmentPage />} />
              <Route path="/supervisor-village-assignment" element={<SupervisorVillageAssignmentPage />} />
              <Route path="/uf-manager" element={<UfManagerPage />} />
              <Route path="/anc-images" element={<UfManagerPage kind="anc" />} />
              <Route path="/masters" element={<MastersPage />} />
              <Route path="/households" element={<HouseholdsPage />} />
              <Route path="/household-members" element={<HouseholdMembersPage />} />
              <Route path="/form-drafts" element={<BhqDraftsPage />} />
              <Route path="/filled-forms" element={<FilledFormsPage />} />
              <Route path="/bhq-drafts" element={<Navigate to="/form-drafts" replace />} />
              <Route path="/household-members/:householdId" element={<HouseholdMembersPage />} />
              <Route path="/tasks" element={<TasksPage />} />
              <Route path="/data-quality" element={<DataQualityPage />} />
              <Route path="/sync-logs" element={<SyncLogsPage />} />
              <Route path="/form-language-management" element={<FormLanguageManagementPage />} />
              <Route path="/form-data-export" element={<FormDataExportPage />} />
              <Route path="/eligible-women" element={<EligibleWomenPage />} />
              <Route
                path="/eligible-pregnancy-tracking"
                element={<EligibleWomenPage trackingOnly />}
              />
              <Route path="/pregnant-women" element={<PregnantWomenPage />} />
              <Route path="/children" element={<ChildrenPage />} />
            </Route>
          </Route>
          <Route path="/" element={<StudyHomePage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

function DashboardEntry() {
  const { user } = useAuth();
  return ["central_admin", "site_data_manager", "site_research_scientist"].includes(user?.role || "") ? <SiteFormTotalsPage /> : <DashboardPage />;
}
