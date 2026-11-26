import React, { useCallback, useEffect, useState } from "react";
import { api } from "./api.js";
import { currentUser, signOut } from "./auth.js";
import Login from "./pages/Login.jsx";
import Home from "./pages/Home.jsx";
import Election from "./pages/Election.jsx";
import Security from "./pages/Security.jsx";
import Admin from "./pages/Admin.jsx";
import { go } from "./nav.js";

function useHashRoute() {
  const [hash, setHash] = useState(window.location.hash || "#/");
  useEffect(() => {
    const on = () => setHash(window.location.hash || "#/");
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash.replace(/^#/, "");
}

export default function App() {
  const route = useHashRoute();
  const [user, setUser] = useState(undefined);
  const [me, setMe] = useState(null);
  const [error, setError] = useState("");

  const refreshMe = useCallback(async () => {
    try {
      setMe(await api("GET", "/me"));
      setError("");
    } catch (e) {
      if (e.status === 401) {
        await signOut();
        setUser(null);
      } else setError(e.message);
    }
  }, []);

  useEffect(() => {
    currentUser().then((u) => setUser(u || null));
  }, []);

  useEffect(() => {
    if (user) refreshMe();
  }, [user, refreshMe]);

  if (user === undefined) return <div className="splash">Loading…</div>;
  if (!user) return <Login onSignedIn={async () => setUser(await currentUser())} />;

  const logout = async () => {
    await signOut();
    setMe(null);
    setUser(null);
    go("/");
  };

  let page;
  const m = route.match(/^\/election\/([^/]+)/);
  if (!me) page = error ? <div className="card error">{error}</div> : <div className="splash">Loading your voter profile…</div>;
  else if (m) page = <Election id={m[1]} me={me} />;
  else if (route.startsWith("/security")) page = <Security me={me} refreshMe={refreshMe} />;
  else if (route.startsWith("/admin") && me.isAdmin) page = <Admin />;
  else page = <Home me={me} refreshMe={refreshMe} />;

  const tab = route.startsWith("/security") ? "security" : route.startsWith("/admin") ? "admin" : "home";

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand" onClick={() => go("/")}>
          <img src="/icon.svg" alt="" />
          <span>Blockchain Voting</span>
        </div>
        <button className="link" onClick={logout}>
          Sign out
        </button>
      </header>
      <main className="content">{page}</main>
      <nav className="tabbar">
        <button className={tab === "home" ? "active" : ""} onClick={() => go("/")}>
          <span className="ti">🗳️</span>Elections
        </button>
        <button className={tab === "security" ? "active" : ""} onClick={() => go("/security")}>
          <span className="ti">🔐</span>Voter ID
        </button>
        {me?.isAdmin && (
          <button className={tab === "admin" ? "active" : ""} onClick={() => go("/admin")}>
            <span className="ti">⚙️</span>Admin
          </button>
        )}
      </nav>
    </div>
  );
}
