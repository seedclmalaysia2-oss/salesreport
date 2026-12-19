import { useEffect, useState } from "react";
import { supabase, fetchAll, aggregateFromRaw } from "./lib/supabase.js";
import { linkCustomers, linkSplitRows } from "./lib/customerLinks.js";
import LoginScreen from "./LoginScreen.jsx";
import WelcomeScreen from "./WelcomeScreen.jsx";
import Dashboard from "./Dashboard.jsx";
// Pre-auth full screens follow the same saved/system light-dark mode as the app.
import { resolveScreenTheme } from "./lib/theme.js";
// data.json is a ~2.5 MB offline fallback. Importing it statically compiled the
// whole dataset into the JS bundle, so every visitor downloaded it before the
// app could start — and then we fetch the live data from Supabase anyway. Load
// it only on the path that actually needs it.
const loadBakedData = () => import("./data.json").then(m => m.default);

// "All" is the reserved sentinel for the aggregate ("All Teams") view, so it must
// never appear as a real salesperson scope. A stale customers_data / brand row
// with sp="All" (left by an older sync that dumped everything into one bucket)
// otherwise renders a bogus "All" filter pill AND double-counts every "All Teams"
// total — it duplicates the per-rep rows, so summing all scopes counts each sale
// twice. Drop it at the source so no view (dashboard, weekly Cust-Adj, charts)
// ever sees it.
const isAggScope = (sp) => String(sp || "").trim().toLowerCase() === "all";

const supabaseConfigured = !!(
  import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY
);

function FullScreenMessage({ title, detail, accent, children }) {
  const t = resolveScreenTheme();
  // Callers pass a dark-theme hex; map the two known ones to the active mode's
  // variant so the title still clears contrast on the light background.
  const resolvedAccent =
    accent === "#F59E0B" ? t.warn :
    (accent === "#E8633B" || accent == null) ? t.accent :
    accent;
  return (
    <div style={{
      minHeight: "100vh", background: t.bg, color: t.ink,
      display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
      fontFamily: "'DM Sans',sans-serif", textAlign: "center", padding: 24,
    }}>
      <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 2, color: t.eyebrow, marginBottom: 8 }}>SEED Malaysia</div>
      <h1 style={{ fontSize: 22, fontWeight: 700, margin: "0 0 12px 0", color: resolvedAccent }}>{title}</h1>
      {detail && <div style={{ fontSize: 13, color: t.sub, maxWidth: 480, lineHeight: 1.6 }}>{detail}</div>}
      {children}
    </div>
  );
}

// Branded loading screen. Shows which stage we're in plus an elapsed counter,
// so a slow network reads as "still working" rather than "frozen". After a
// while it says so explicitly instead of leaving the user guessing.
function LoadingScreen({ stage }) {
  const t = resolveScreenTheme();
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setElapsed(e => e + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div style={{
      minHeight: "100vh", background: t.bg, color: t.ink,
      display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
      fontFamily: "'DM Sans',sans-serif", textAlign: "center", padding: 24,
    }}>
      <style>{`
        @keyframes seedspin { to { transform: rotate(360deg); } }
        @keyframes seedpulse { 0%,100% { opacity:.35 } 50% { opacity:1 } }
        @keyframes seedbar { 0% { left:-40% } 100% { left:100% } }
      `}</style>

      <div style={{
        width: 54, height: 54, borderRadius: "50%", marginBottom: 22,
        border: `3px solid ${t.accentDisabled}`, borderTopColor: t.accent,
        animation: "seedspin 0.9s linear infinite",
      }} />

      <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 2, color: t.eyebrow, marginBottom: 6 }}>
        SEED Malaysia
      </div>
      <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 14 }}>Sales Dashboard</div>

      <div style={{
        position: "relative", width: "min(280px, 80vw)", height: 4, borderRadius: 2,
        background: t.track, overflow: "hidden", marginBottom: 14,
      }}>
        <div style={{
          position: "absolute", top: 0, height: "100%", width: "40%", borderRadius: 2,
          // A solid travelling block, not a gradient sweep. The system has no
          // gradients, and a flat bar reads at least as clearly in sunlight.
          background: t.accent,
          animation: "seedbar 1.2s ease-in-out infinite",
        }} />
      </div>

      <div style={{ fontSize: 13, color: t.sub, animation: "seedpulse 1.8s ease-in-out infinite" }}>
        {stage}
      </div>
      <div style={{ fontSize: 11, color: t.eyebrow, marginTop: 8, fontFamily: "'Space Mono',monospace" }}>
        {elapsed}s
      </div>
      {elapsed >= 8 && (
        <div style={{ fontSize: 11, color: t.warn, marginTop: 12, maxWidth: 320, lineHeight: 1.6 }}>
          Still working — a slow connection can make the first load take a little longer.
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [data, setData] = useState(null);
  const [user, setUser] = useState(null);
  const [profileError, setProfileError] = useState(null);
  const [staleData, setStaleData] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [loadStage, setLoadStage] = useState("Starting…");
  const [brandsLoading, setBrandsLoading] = useState(false);

  useEffect(() => {
    if (!supabaseConfigured) {
      setSessionLoaded(true);
      return;
    }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setSessionLoaded(true);
    }).catch(() => {
      // Auth unreachable. Stay on the login screen rather than letting anyone
      // in — an outage must never widen access.
      setSessionLoaded(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, sess) => {
      setSession(sess);
      if (!sess) {
        setUser(null);
        setData(null);
        setProfileError(null);
      }
    });
    return () => sub.subscription?.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) return;

    // Guard against a stale run landing last. `session` and `refreshTick` can
    // both change while a previous run's fetchAll calls are still in flight
    // (fast sign-out → sign-in, or Refresh pressed twice). Without this the
    // older closure — holding the *previous* session — resolves afterwards and
    // overwrites the correct user/data with the one we already moved on from.
    let cancelled = false;
    const live = (fn) => (...args) => { if (!cancelled) fn(...args); };
    const setProfileErrorLive = live(setProfileError);
    const setLoadStageLive = live(setLoadStage);
    const setUserLive = live(setUser);
    const setDataLive = live(setData);
    const setStaleDataLive = live(setStaleData);
    const setBrandsLoadingLive = live(setBrandsLoading);

    (async () => {
      setProfileErrorLive(null);
      setLoadStageLive("Verifying your access…");

      // Role first, and on its own. If this read fails we must not guess —
      // an unknown role is treated as "no access", never as admin.
      let profile;
      try {
        const { data: row, error } = await supabase
          .from("sp_user_map")
          // "*" rather than a column list so a missing newer column (can_upload,
          // migration 0022) can't fail the profile read and lock everyone out.
          .select("*")
          .eq("user_id", session.user.id)
          .maybeSingle();
        if (error) throw error;
        profile = row;
      } catch (e) {
        setProfileErrorLive(
          "Could not verify your account permissions. Please try again — " +
          "if this persists, contact your admin. " + (e.message || e)
        );
        return;
      }

      if (!profile) {
        setProfileErrorLive(
          `${session.user.email} is signed in but is not mapped to a salesperson yet, ` +
          "so there is no data to show. Ask your admin to add you in the Users panel."
        );
        return;
      }

      setUserLive({
        email: session.user.email,
        sp: profile.sp,
        // Display name for the welcome screen; falls back to the rep code / email.
        name: profile.name || profile.full_name || profile.display_name || null,
        isAdmin: !!profile.is_admin,
        // Uploaders (warehouse@, cs@) get the Data tab and the weekly rebuild
        // but none of the admin panels. RLS enforces it (0022).
        canUpload: !!profile.is_admin || !!profile.can_upload,
        // Admins always see all; everyone else sees all unless an admin has
        // restricted them (can_view_all = false).
        canViewAll: !!profile.is_admin || !!profile.can_view_all,
        managedSps: profile.managed_sps || [],
      });

      // Data second. RLS already limits these reads to this user's scope, so
      // whatever comes back is what they are allowed to see.
      //
      // brand_sales_data is ~24k rows = ~25 paginated requests, an order of
      // magnitude more than everything else combined, and nothing on the
      // landing tab needs it. Render on the small tables first, then fold the
      // brand rows in when they arrive — the charts that use them recompute on
      // the new object.
      try {
        setLoadStageLive("Loading sales data…");
        // invoiceFiles: metadata only (no rows_json) so the Weekly Sales card
        // can show which archived files feed the current view. RLS on
        // data_files returns empty for non-admins, so the extra fetch is a
        // no-op for them — no server-side gate needed here.
        const [customers, targets, weekly, allFiles, productMonthly, productCosts] = await Promise.all([
          fetchAll("customers_data", "sp,year,customer,months,total"),
          fetchAll("sales_targets", "year,month,sp,target_amt"),
          fetchAll("weekly_sales", "period_start,period_end,sp,amount,uploaded_at"),
          fetchAll("data_files", "id,name,kind,sp,year,uploaded_at,deleted_at")
            .then(rows => rows.filter(r => !r.deleted_at))
            .catch(() => []),
          // Month x salesperson x product roll-up behind the Monthly Trends
          // product view. Optional: before migration 0021 is applied the table
          // doesn't exist, and that must not take the rest of the dashboard down.
          fetchAll("product_monthly_sales", "year,month,sp,product,qty,amount")
            .then(rows => rows.filter(r => !isAggScope(r.sp)))
            .catch(() => []),
          // Cost per box for the ROI tab. A separate read on purpose: until
          // migration 0023 adds these columns, asking for them above would fail
          // the whole product trend. Without cost the tab shows "Cost pending".
          fetchAll("product_monthly_sales", "year,sp,product,cost,cost_qty")
            .then(rows => rows.filter(r => !isAggScope(r.sp)))
            .catch(() => []),
        ]);

        // Product-Group cross-tab (customer × Stock-Group). One small workbook
        // per year, so we read its parsed rows straight from data_files rather
        // than maintaining a fact table. Migration 0016 makes kind='group' rows
        // readable by every signed-in user (a shared board, like weekly_sales),
        // so the Group views work for the whole sales team, not just admins.
        let groupRows = [];
        try {
          const { data: gfiles } = await supabase
            .from("data_files")
            .select("year,rows_json")
            .eq("kind", "group")
            .is("deleted_at", null);
          for (const f of gfiles || []) {
            for (const r of f.rows_json || []) groupRows.push({ ...r, year: r.year ?? f.year });
          }
        } catch (e) {
          console.warn("Group rows unavailable:", e);
        }

        // Same customer names and owners on every tab (see customerLinks.js).
        const linked = linkCustomers(customers.filter(r => !isAggScope(r.sp)));
        const linkedGroups = linkSplitRows(groupRows, linked);

        const withTotals = (brandSales) => {
          // Strip the "All" sentinel scope from both fact sources before
          // aggregating, so data.summary / data.salespeople / data.brandSales
          // carry only real reps (no bogus "All" pill, no doubled totals).
          const aggregated = aggregateFromRaw(
            linked,
            linkSplitRows((brandSales || []).filter(r => !isAggScope(r.sp)), linked),
          );
          // Customers the Sales Analysis export left WITHOUT a salesman are
          // stored under sp "All" and stripped above. They're still real
          // sales, so hand their per-year monthly totals to the Weekly card
          // separately — it reconciles them as an "Unassigned" line so the
          // month ties to the full Sales Analysis total.
          const unassigned = new Map(); // year -> { sp, year, months }
          for (const r of customers) {
            if (!isAggScope(r.sp)) continue;
            const u = unassigned.get(r.year) || { sp: "All", year: r.year, months: new Array(12).fill(0) };
            for (let i = 0; i < 12; i++) u.months[i] += Number(r.months?.[i]) || 0;
            unassigned.set(r.year, u);
          }
          aggregated.custUnassigned = [...unassigned.values()];
          aggregated.targets = targets.map(t => ({
            year: t.year, month: t.month, sp: t.sp, target: Number(t.target_amt),
          }));
          aggregated.weeklySales = weekly.map(w => ({
            periodStart: w.period_start, periodEnd: w.period_end,
            sp: w.sp, amount: Number(w.amount), uploadedAt: w.uploaded_at,
          }));
          aggregated.invoiceFiles = allFiles.filter(f => f.kind === "invoice").map(f => ({
            id: f.id,
            name: f.name,
            year: f.year,
            uploadedAt: f.uploaded_at ? new Date(f.uploaded_at).getTime() : null,
          }));
          // Every live source file (customer / brand / invoice) with its year, so
          // the dashboard footer can show which file feeds each view.
          aggregated.dataFiles = allFiles.map(f => ({
            name: f.name, kind: f.kind, sp: f.sp, year: f.year,
            uploadedAt: f.uploaded_at ? new Date(f.uploaded_at).getTime() : null,
          }));
          // Raw customer × Stock-Group rows { year, customer, sp, group, amount, qty }
          // for the Product Group Performance and Customer × Group views.
          aggregated.groupRows = linkedGroups;
          aggregated.productMonthly = productMonthly.map(r => ({
            year: r.year, month: r.month, sp: r.sp, product: r.product,
            qty: Number(r.qty) || 0, amount: Number(r.amount) || 0,
          }));
          aggregated.productCosts = productCosts;
          return aggregated;
        };

        setDataLive(withTotals([]));   // dashboard is usable from here
        setStaleDataLive(false);
        setBrandsLoadingLive(true);

        fetchAll("brand_sales_data", "sp,year,customer,brand,amt,qty")
          .then(brandSales => { setDataLive(withTotals(brandSales)); })
          .catch(e => { console.warn("Brand rows unavailable:", e); })
          .finally(() => setBrandsLoadingLive(false));
      } catch (e) {
        // Showing the baked-in snapshot to an already-authenticated user is a
        // display fallback, not an access decision — their role stays as read.
        console.warn("Live tables unreachable, falling back to baked-in snapshot:", e);
        setLoadStageLive("Loading offline snapshot…");
        try {
          setDataLive(await loadBakedData());
          setStaleDataLive(true);
        } catch (err) {
          setProfileErrorLive(`Could not load any data: ${err.message || err}`);
        }
      }
    })();

    return () => { cancelled = true; };
  }, [session, refreshTick]);

  // Palette for the chrome App renders around the app (sign-out button on the
  // error screen, the stale-data banner). Same mode the Dashboard resolves.
  const screen = resolveScreenTheme();

  if (!supabaseConfigured) {
    return (
      <FullScreenMessage
        title="Not configured"
        detail="VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are missing. Copy .env.example to .env and fill them in, then restart the dev server."
      />
    );
  }

  if (!sessionLoaded) return <LoadingScreen stage="Checking your session…" />;

  if (!session) return <LoginScreen />;

  if (profileError) {
    return (
      <FullScreenMessage title="Account not ready" detail={profileError} accent="#F59E0B">
        <button onClick={() => supabase.auth.signOut()} style={{
          marginTop: 20, padding: "8px 18px", fontSize: 13, fontWeight: 600,
          background: "transparent", border: `1px solid ${screen.inputBorder}`,
          color: screen.sub, borderRadius: 8, cursor: "pointer",
          fontFamily: "'DM Sans',sans-serif",
        }}>Sign out</button>
      </FullScreenMessage>
    );
  }

  // Once we know who the user is, greet them by name on the HR-standard welcome
  // screen while the dashboard data loads. Before the profile resolves (no user
  // yet) keep the neutral loader.
  if (!data || !user) {
    return user
      ? <WelcomeScreen name={user.name || user.sp} stage={loadStage} />
      : <LoadingScreen stage={loadStage} />;
  }

  return (
    <>
      {staleData && (
        <div style={{
          position:"sticky",top:0,zIndex:50,
          background:"rgba(245,158,11,0.12)",borderBottom:"1px solid rgba(245,158,11,0.3)",
          color:screen.warn,padding:"8px 20px",fontSize:12,fontFamily:"'DM Sans',sans-serif",
          display:"flex",alignItems:"center",justifyContent:"center",gap:10,flexWrap:"wrap",textAlign:"center"
        }}>
          <span>⚠ Live data backend is unreachable — showing the baked-in snapshot, which may be out of date.</span>
          <button onClick={() => setRefreshTick(t => t + 1)} style={{
            background:"transparent",border:"1px solid rgba(245,158,11,0.4)",color:screen.warn,
            borderRadius:6,padding:"3px 10px",fontSize:11,cursor:"pointer"
          }}>Retry</button>
        </div>
      )}
      <Dashboard
        data={data}
        user={user}
        brandsLoading={brandsLoading}
        onLogout={() => supabase.auth.signOut()}
        onRefresh={() => setRefreshTick(t => t + 1)}
      />
    </>
  );
}
