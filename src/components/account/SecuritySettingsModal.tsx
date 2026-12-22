"use client";

import { useState } from "react";
import { Lock } from "lucide-react";
import AccountModal from "@/components/account/AccountModal";
import { userAPI, type UserProfile } from "@/lib/api";

type SecurityView = "overview" | "password";

function daysAgo(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / (1000 * 60 * 60 * 24));
  return days < 1 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`;
}

/** Changing the password. Changing it signs out every other browser. */
export default function SecuritySettingsModal({ isOpen, onClose, profile, onProfileChange, onSuccess }: {
  isOpen: boolean;
  onClose: () => void;
  profile: UserProfile | null;
  /** Called with the fields that changed, so the page can show them without a reload. */
  onProfileChange: (changes: Partial<UserProfile>) => void;
  onSuccess: (message: string) => void;
}) {
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [securityView, setSecurityView] = useState<SecurityView>("overview");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const resetSecurityState = () => {
    setSecurityView("overview");
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setError(null);
  };

  const handleChangePassword = async () => {
    if (newPassword !== confirmPassword) {
      setError("The new passwords don't match.");
      return;
    }
    if (newPassword.length < 8) {
      setError("The new password needs at least 8 characters.");
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      const result = await userAPI.changePassword(currentPassword, newPassword);
      onProfileChange({ passwordChangedAt: result.passwordChangedAt });
      resetSecurityState();
      onSuccess("Password changed. Other browsers are signed out.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The password wasn't changed. Try again.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AccountModal
      isOpen={isOpen}
      onClose={() => {
        resetSecurityState();
        onClose();
      }}
      title="Security Settings"
    >
      <div className="flex flex-col gap-4">
        {securityView === "overview" && (
          <div className="well flex items-center gap-4 p-4">
            <Lock size={16} aria-hidden="true" className="text-muted shrink-0" />
            <div className="flex-1 min-w-0">
              <span className="text-sm font-medium text-ink">Password</span>
              <p className="text-xs text-muted">
                {profile?.passwordChangedAt ? `Last changed ${daysAgo(profile.passwordChangedAt)}` : "Never changed"}
              </p>
            </div>
            <button type="button" onClick={() => setSecurityView("password")} className="btn btn-secondary btn-sm shrink-0">
              Change
            </button>
          </div>
        )}

        {securityView === "password" && (
          <div className="flex flex-col gap-4">
            <div>
              <label htmlFor="acct-current-password" className="field-label">Current Password</label>
              <input
                id="acct-current-password"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="field"
              />
            </div>
            <div>
              <label htmlFor="acct-new-password" className="field-label">New Password</label>
              <input
                id="acct-new-password"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min. 8 characters"
                className="field"
              />
            </div>
            <div>
              <label htmlFor="acct-confirm-password" className="field-label">Confirm New Password</label>
              <input
                id="acct-confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="field"
              />
            </div>
            <button
              type="button"
              onClick={handleChangePassword}
              disabled={isSaving || !currentPassword || !newPassword || !confirmPassword}
              className="btn btn-primary btn-block"
            >
              {isSaving ? "Changing..." : "Change Password"}
            </button>
            <button type="button" onClick={resetSecurityState} className="btn btn-ghost btn-block">
              Back
            </button>
          </div>
        )}

        {error && (
          <div className="notice notice-error items-center text-xs" role="alert">
            <span className="flex-1 min-w-0">{error}</span>
            <button type="button" onClick={() => setError(null)} className="btn btn-ghost btn-sm shrink-0">Dismiss</button>
          </div>
        )}
      </div>
    </AccountModal>
  );
}
