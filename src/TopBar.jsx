import InstallApp from "./InstallApp.jsx";
import TopMenu from "./TopMenu.jsx";
import { useBuildLabel } from "./BuildLabel.jsx";
import { SEED_APPS, HUB_APP, THIS_APP } from "./lib/seedApps.js";
import logoUrl from "./assets/seed-logo.png";
import "./topbar.css";

// The SEED top navigation (house standard, first built for SEED MY HR on
// 2026-11-21 after the wholesale portal's bar; see the HR repo's seed-app-icon
// skill). One full-width row. Since 2026-12-03 (GM, same standard as HR): on
// the left the logo, the "Sales" pill that opens the SEED CL app switcher, the
// build badge and the theme icon; the year chips in the middle; who is signed
// in at the right end, opening the account menu (Install app, Reload, Sign out).

const caret = (
  <svg className="tb-caret" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>
);

function initials(name) {
  const w = String(name || "").trim().split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] ?? "") + (w[1]?.[0] ?? "")).toUpperCase() || "?";
}

export default function TopBar({ user, years, selectedYear, onYear, themeMode, onToggleTheme, onLogout }) {
  const build = useBuildLabel();
  const name = user?.name || (user?.isAdmin ? "Admin" : user?.sp) || user?.email || "";
  const role = user?.isAdmin ? "Admin" : user?.canUpload ? "Uploader" : user?.sp ? `Sales · ${user.sp}` : "Sales";
  const dark = themeMode === "dark";
  const buildText = build || "test build";
  const buildShort = buildText.replace(/^\d{6}\s+/, "");

  return (
    <header className="tb">
      <div className="tb-left">
        <a className="tb-brand" href="/" aria-label="Sales dashboard">
          <img className="tb-logo" src={logoUrl} alt="" />
        </a>
        <TopMenu
          className="tb-pill tb-app" panelClass="as-panel" label="Sales. Switch to another SEED CL app"
          button={<>
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 3v18h18" /><path d="m7 15 4-4 3 3 6-6" /></svg>
            Sales
            {caret}
          </>}
        >
          <p className="tm-head">SEED CL apps</p>
          {/* Only the GM and admins see the other SEED CL apps (GM, 2026-12-03); everyone else sees this app and the hub. */}
          {(user?.isAdmin ? SEED_APPS : SEED_APPS.filter(a => a.key === THIS_APP)).map(a => {
            const here = a.key === THIS_APP;
            return (
              <a key={a.key} className="as-item" href={here ? "/" : a.href} aria-current={here ? "true" : undefined}>
                <span className="as-mark" aria-hidden="true">{a.name.slice(0, 1)}</span>
                <span className="as-text"><span className="as-name">{a.name}</span><span className="as-hint">{a.hint}</span></span>
                {here && <svg className="as-tick" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-label="This app"><path d="m5 12 5 5 9-10" /></svg>}
              </a>
            );
          })}
          <a className="as-item as-hub" href={HUB_APP.href}>
            <span className="as-mark" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></svg>
            </span>
            <span className="as-text"><span className="as-name">{HUB_APP.name}</span><span className="as-hint">{HUB_APP.hint}</span></span>
          </a>
        </TopMenu>
        {/* On a phone the badge keeps just "build 00215" so it still fits beside the
            pill; the full label is in the account menu too (GM, 2026-12-17). */}
        <span className="tb-build" title={buildText}>
          <span className="tb-build-full">{buildText}</span>
          <span className="tb-build-short">{buildShort}</span>
        </span>
        <button type="button" className="tb-icon" onClick={onToggleTheme}
          aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} title={dark ? "Light mode" : "Dark mode"}>
          {dark ? (
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
          ) : (
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" /></svg>
          )}
        </button>
      </div>

      <nav className="tb-nav" aria-label="Top bar">
        <div className="tb-years" role="group" aria-label="Year">
          {years.map(y => (
            <button key={y} type="button" className="tb-link" aria-pressed={y === selectedYear} onClick={() => onYear(y)}>{y}</button>
          ))}
        </div>
      </nav>

      <div className="tb-right">
        {user && (
          <TopMenu
            className="tb-who" panelClass="um-panel" label={`Signed in as ${name}. Account menu`}
            button={<>
              <span className="tb-avatar" aria-hidden="true">{initials(name)}</span>
              <span className="tb-who-text">
                <span className="tb-name" title={user.email || name}>{name}</span>
                <span className="tb-role">{role}</span>
              </span>
              {caret}
            </>}
          >
            <div className="um-who">
              <span className="um-name">{name}</span>
              <span className="um-role">{role}</span>
              <span className="um-build">Version {buildText}</span>
            </div>
            <InstallApp className="um-item" />
            <button type="button" className="um-item" onClick={() => window.location.reload()}>
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></svg>
              Reload
            </button>
            {onLogout && (
              <button type="button" className="um-item um-out" onClick={onLogout}>
                <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5" /><path d="M21 12H9" />
                </svg>
                Sign out
              </button>
            )}
          </TopMenu>
        )}
      </div>
    </header>
  );
}
