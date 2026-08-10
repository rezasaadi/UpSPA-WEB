import { createServer } from "node:http";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
const PORT = Number(process.env.PORT || 3000);
const users = new Map();
function htmlPage(title, body, benchmarkState = "ready") {
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    body {
      font-family: system-ui, sans-serif;
      max-width: 720px;
      margin: 40px auto;
      padding: 0 16px;
    }
    nav a { margin-right: 12px; }
    label {
      display: block;
      margin-top: 14px;
      font-weight: 600;
    }
    input, button {
      width: 100%;
      box-sizing: border-box;
      padding: 8px;
      margin-top: 6px;
    }
    button { margin-top: 18px; cursor: pointer; }
    .box {
      background: #f5f5f5;
      padding: 12px;
      border-radius: 8px;
      margin-top: 20px;
    }
    code { background: #eee; padding: 2px 4px; }
  </style>
</head>
<body data-benchmark-state="${escapeHtml(benchmarkState)}">
  <nav>
    <a href="/">Home</a>
    <a href="/register">Register</a>
    <a href="/login">Login</a>
    <a href="/secret-update">Secret update</a>
  </nav>
  <hr />
  ${body}
</body>
</html>`;
}
function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
function sendHtml(res, status, title, body, benchmarkState = "ready") {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
  res.end(htmlPage(title, body, benchmarkState));
}
function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(JSON.stringify(data));
}
async function readForm(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  return new URLSearchParams(raw);
}
function hashPassword(password) {
  const salt = randomBytes(16).toString("base64url");
  const hash = scryptSync(password, salt, 32).toString("base64url");
  return `${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  try {
    const [salt, expectedB64] = stored.split(":");
    const actual = scryptSync(password, salt, 32);
    const expected = Buffer.from(expectedB64, "base64url");
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
function homePage(res) {
  const accounts = Array.from(users.keys());
  sendHtml(
    res,
    200,
    "UpSPA Light Login Server",
    `<h1>UpSPA Light Login Server</h1>
     <p>This login server does not know UpSPA. It only stores and verifies the password value submitted by the browser.</p>
     <div class="box">
       <p><b>Registered controlled accounts:</b></p>
       ${
         accounts.length
           ? `<ul>${accounts.map((u) => `<li><code>${escapeHtml(u)}</code></li>`).join("")}</ul>`
           : `<p>No accounts registered yet.</p>`
       }
     </div>`
  );
}
function registerPage(res, msg = "") {
  sendHtml(
    res,
    200,
    "Register",
    `<h1>Register</h1>
     <p>User enters login-server account id and UpSPA master password. Extension replaces password with <code>vInfo</code>.</p>
     ${msg}
     <form method="post" action="/register" data-upspa-flow="register">
       <label>
         Main UpSPA UID
         <input id="uid" name="uid" autocomplete="username" required />
       </label>
       <label>
         Login-server UID'
         <input id="account_id" name="account_id" value="alice" autocomplete="username" required />
       </label>
       <label>
         UpSPA master password
         <input type="password" name="password" autocomplete="new-password" />
       </label>
       <label>
         Confirm UpSPA master password
         <input type="password" name="password_confirm" autocomplete="new-password" />
       </label>
       <button type="submit">Register</button>
     </form>`
  );
}
function loginPage(res, msg = "") {
  sendHtml(
    res,
    200,
    "Login",
    `<h1>Login</h1>
     <p>User enters account id and UpSPA master password. Extension replaces password with <code>vInfoPrime</code>.</p>
     ${msg}
     <form method="post" action="/login" data-upspa-flow="auth">
       <label>
         Main UpSPA UID
         <input id="uid" name="uid" autocomplete="username" required />
       </label>
       <label>
         Login-server UID'
         <input id="account_id" name="account_id" value="alice" autocomplete="username" required />
       </label>
       <label>
         UpSPA master password
         <input type="password" name="password" autocomplete="current-password" />
       </label>
       <button type="submit">Login</button>
     </form>`
  );
}

function benchmarkScenarioPage(res, scenario) {
  const standard = `<form method="post" action="/login" data-upspa-flow="auth">
    <label>Account <input name="account_id" autocomplete="username" required /></label>
    <label>Password <input type="password" name="password" autocomplete="current-password" required /></label>
    <button type="submit">Sign in</button>
  </form>`;
  const registration = `<form method="post" action="/register" data-upspa-flow="register">
    <label>Account <input name="account_id" autocomplete="username" required /></label>
    <label>Password <input type="password" name="password" autocomplete="new-password" required /></label>
    <label>Confirm <input type="password" name="password_confirm" autocomplete="new-password" required /></label>
    <button type="submit">Register</button>
  </form>`;
  const passwordUpdate = `<form method="post" action="/secret-update" data-upspa-flow="secret-update">
    <label>Account <input name="account_id" autocomplete="username" required /></label>
    <label>Current password <input type="password" name="old_password" autocomplete="current-password" required /></label>
    <label>New password <input type="password" name="new_password" autocomplete="new-password" required /></label>
    <label>Confirm new password <input type="password" name="new_password_confirm" autocomplete="new-password" required /></label>
    <button type="submit">Update password</button>
  </form>`;
  const scenarios = {
    "standard-login": standard,
    registration,
    "password-update": passwordUpdate,
    "modal-login": `<button id="open-modal" type="button">Open sign in</button><dialog id="login-modal">${standard}</dialog>
      <script>document.querySelector('#open-modal').addEventListener('click',()=>document.querySelector('#login-modal').showModal())</script>`,
    "dynamic-login": `<div id="mount">Waiting for form</div><script>setTimeout(()=>{document.querySelector('#mount').innerHTML=${JSON.stringify(standard)};document.body.dataset.benchmarkState='form-ready'},150)</script>`,
    "multi-step-login": `<section id="step-one"><label>Account <input id="step-account" autocomplete="username" /></label><button id="continue" type="button">Continue</button></section>
      <form id="step-two" method="post" action="/login" data-upspa-flow="auth" hidden><input type="hidden" name="account_id" /><label>Password <input type="password" name="password" autocomplete="current-password" required /></label><button type="submit">Sign in</button></form>
      <script>document.querySelector('#continue').addEventListener('click',()=>{document.querySelector('#step-two [name=account_id]').value=document.querySelector('#step-account').value;document.querySelector('#step-one').hidden=true;document.querySelector('#step-two').hidden=false;document.body.dataset.benchmarkState='password-step-ready'})</script>`,
    "controlled-input-login": `${standard}<output id="model-state"></output><script>for(const input of document.querySelectorAll('input'))input.addEventListener('input',()=>{document.querySelector('#model-state').value=Array.from(document.querySelectorAll('input')).map(item=>item.value.length).join(',')})</script>`,
  };
  const body = scenarios[scenario];
  if (!body) return sendHtml(res, 404, "Unknown benchmark scenario", "<h1>Unknown scenario</h1>", "scenario-not-found");
  return sendHtml(res, 200, `Benchmark: ${scenario}`, `<h1>${escapeHtml(scenario)}</h1>${body}`, "form-ready");
}
function secretUpdatePage(res, msg = "", status = 200) {
  sendHtml(
    res,
    status,
    "Secret Update",
    `<h1>Secret Update</h1>
     <p>
       This rotates the login-server secret for this account.
       It is NOT a master password update.
     </p>
     ${msg}
     <form method="post"
           action="/secret-update"
           data-upspa-flow="secret-update">
       <label>
         Main UpSPA UID
         <input
           id="uid"
           name="uid"
           autocomplete="username"
           required
         />
       </label>
       <label>
         Login-server UID'
         <input
           id="account_id"
           name="account_id"
           value="alice"
           autocomplete="username"
           required
         />
       </label>
       <label>
         UpSPA master password
         <input
           type="password"
           name="upspa_master_password"
           autocomplete="current-password"
         />
       </label>
       <input type="hidden" name="old_password" />
       <input type="hidden" name="new_password" />
       <button type="submit">
         Rotate login-server secret
       </button>
     </form>`
  );
}
async function handleRegister(req, res) {
  const form = await readForm(req);
  const accountId = String(form.get("account_id") || "").trim();
  const password = String(form.get("password") || "");
  const confirm = String(form.get("password_confirm") || "");
  if (!accountId || !password) {
    return registerPage(res, `<p class="box">Missing account id or password.</p>`);
  }
  if (password !== confirm) {
    return registerPage(res, `<p class="box">Password fields do not match.</p>`);
  }
  if (users.has(accountId)) {
    return registerPage(res, `<p class="box">Account already exists: <code>${escapeHtml(accountId)}</code></p>`);
  }
  users.set(accountId, hashPassword(password));
  return sendHtml(
    res,
    201,
    "Registered",
    `<h1>Registered</h1>
     <p>Account <code>${escapeHtml(accountId)}</code> registered successfully.</p>
     <p><a href="/login">Go to login</a></p>`,
    "registration-success"
  );
}
async function handleLogin(req, res) {
  const form = await readForm(req);
  const accountId = String(form.get("account_id") || "").trim();
  const password = String(form.get("password") || "");
  const stored = users.get(accountId);
  if (!stored || !verifyPassword(password, stored)) {
    return loginPage(res, `<p class="box">Login failed.</p>`);
  }
  return sendHtml(
    res,
    200,
    "Login success",
    `<h1>Login success</h1>
     <p>Account <code>${escapeHtml(accountId)}</code> authenticated.</p>`,
    "login-success"
  );
}
async function handleSecretUpdate(req, res) {
  const form = await readForm(req);
  const accountId = String(form.get("account_id") || "").trim();
  const oldPassword = String(form.get("old_password") || "");
  const newPassword = String(form.get("new_password") || "");
  if (!accountId) {
    return secretUpdatePage(
      res,
      `<p class="box">Secret update failed: account id is empty.</p>`,
      400
    );
  }
  if (!users.has(accountId)) {
    return secretUpdatePage(
      res,
      `<p class="box">Secret update failed: account does not exist: <code>${escapeHtml(accountId)}</code>.</p>`,
      404
    );
  }
  if (!oldPassword) {
    return secretUpdatePage(
      res,
      `<p class="box">Secret update failed: old secret is empty. The extension probably did not fill <code>old_password</code>.</p>`,
      400
    );
  }
  if (!newPassword) {
    return secretUpdatePage(
      res,
      `<p class="box">Secret update failed: new secret is empty. The extension probably did not fill <code>new_password</code>.</p>`,
      400
    );
  }
  const stored = users.get(accountId);
  if (!verifyPassword(oldPassword, stored)) {
    return secretUpdatePage(
      res,
      `<p class="box">Secret update failed: old secret did not verify. This usually means the extension generated a different <code>vInfoPrime</code> from the one used during registration/login, or the LSJ/account id changed.</p>`,
      401
    );
  }
  users.set(accountId, hashPassword(newPassword));
  return sendHtml(
    res,
    200,
    "Secret updated",
    `<h1>Secret updated</h1>
     <p>Account <code>${escapeHtml(accountId)}</code> now has a new login-server secret.</p>
     <p><a href="/login">Login again</a></p>`,
    "password-update-success"
  );
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host}`);

    if (req.method === "GET" && url.pathname === "/health") {
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "OPTIONS" && url.pathname === "/upspa/registration-status") {
      return sendJson(res, 204, {});
    }

    if (req.method === "GET" && url.pathname === "/upspa/registration-status") {
      const accountId = String(url.searchParams.get("account_id") || "").trim();

      return sendJson(res, 200, {
        account_id: accountId,
        registered: Boolean(accountId && users.has(accountId)),
      });
    }

    if (req.method === "GET" && url.pathname === "/") return homePage(res);
    if (req.method === "GET" && url.pathname === "/register") return registerPage(res);
    if (req.method === "GET" && url.pathname === "/login") return loginPage(res);
    if (req.method === "GET" && url.pathname === "/secret-update") return secretUpdatePage(res);
    if (req.method === "GET" && url.pathname.startsWith("/benchmark/")) {
      return benchmarkScenarioPage(res, url.pathname.slice("/benchmark/".length));
    }
    if (req.method === "POST" && url.pathname === "/benchmark/reset") {
      users.clear();
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/register") return await handleRegister(req, res);
    if (req.method === "POST" && url.pathname === "/login") return await handleLogin(req, res);
    if (req.method === "POST" && url.pathname === "/secret-update") return await handleSecretUpdate(req, res);

    sendHtml(res, 404, "Not found", "<h1>404</h1>");
  } catch (e) {
    sendHtml(res, 500, "Server error", `<h1>500</h1><pre>${escapeHtml(e?.stack || e)}</pre>`);
  }
});

server.listen(PORT, () => {
  console.log(`Light login server running at http://localhost:${PORT}`);
});
