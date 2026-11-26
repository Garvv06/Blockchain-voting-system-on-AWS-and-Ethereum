// Authentication: Amazon Cognito (via AWS Amplify) on AWS, a local stand-in inside Docker.
const cfg = window.APP_CONFIG || { mode: "local", apiUrl: "/api" };
export const isAws = cfg.mode === "aws";

let amplify;
async function amp() {
  if (!amplify) {
    const { Amplify } = await import("aws-amplify");
    amplify = await import("aws-amplify/auth");
    Amplify.configure({
      Auth: { Cognito: { userPoolId: cfg.userPoolId, userPoolClientId: cfg.userPoolClientId, loginWith: { email: true } } },
    });
  }
  return amplify;
}

const LOCAL_KEY = "bv.localToken";

function decodeJwt(token) {
  try {
    return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return null;
  }
}

/** Returns the current ID token or null. */
export async function getIdToken() {
  if (isAws) {
    const a = await amp();
    const session = await a.fetchAuthSession();
    return session.tokens?.idToken?.toString() || null;
  }
  const t = localStorage.getItem(LOCAL_KEY);
  const claims = t && decodeJwt(t);
  if (!claims || claims.exp * 1000 < Date.now()) return null;
  return t;
}

export async function currentUser() {
  const token = await getIdToken().catch(() => null);
  if (!token) return null;
  const c = decodeJwt(token);
  return { email: c.email, groups: c["cognito:groups"] || [] };
}

async function localAuth(path, email, password) {
  const res = await fetch(`${cfg.apiUrl}/auth/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Sign in failed");
  localStorage.setItem(LOCAL_KEY, data.idToken);
  return { done: true };
}

/** @returns {{done: boolean, needsConfirmation?: boolean}} */
export async function signIn(email, password) {
  if (!isAws) return localAuth("login", email, password);
  const a = await amp();
  const r = await a.signIn({ username: email, password });
  if (r.nextStep?.signInStep === "CONFIRM_SIGN_UP") return { done: false, needsConfirmation: true };
  if (!r.isSignedIn) throw new Error(`Additional sign-in step required: ${r.nextStep?.signInStep}`);
  return { done: true };
}

export async function signUp(email, password) {
  if (!isAws) return localAuth("signup", email, password);
  const a = await amp();
  const r = await a.signUp({ username: email, password, options: { userAttributes: { email } } });
  if (r.nextStep?.signUpStep === "CONFIRM_SIGN_UP") return { done: false, needsConfirmation: true };
  return signIn(email, password);
}

export async function confirmSignUp(email, code, password) {
  const a = await amp();
  await a.confirmSignUp({ username: email, confirmationCode: code });
  return signIn(email, password);
}

export async function resendCode(email) {
  const a = await amp();
  await a.resendSignUpCode({ username: email });
}

export async function signOut() {
  if (isAws) {
    const a = await amp();
    await a.signOut();
  } else {
    localStorage.removeItem(LOCAL_KEY);
  }
}
