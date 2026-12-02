(() => {
  const login = document.getElementById("login");
  const account = document.getElementById("account");
  const consent = document.getElementById("consent");
  const deny = document.getElementById("deny");
  const grants = document.getElementById("grants");
  const status = document.getElementById("status");
  const display = (message) => {
    status.textContent = message;
  };
  let token;
  try {
    token = localStorage.getItem("token");
  } catch {
    /* Login still works without browser storage. */
  }

  async function request(path, { method = "GET", data, authenticated = true } = {}) {
    const headers = {};
    if (token && authenticated) headers.Authorization = `Bearer ${token}`;
    if (data) headers["Content-Type"] = "application/json";
    const response = await fetch(path, { method, headers, body: data ? JSON.stringify(data) : undefined, cache: "no-store" });
    if (response.status === 204) return;
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || body.message || "The request failed. Try again.");
    return body;
  }

  async function reloadGrants() {
    const entries = await request("/api/integrations/grants");
    const list = document.getElementById("grant-list");
    list.replaceChildren();
    if (!entries.length) {
      const item = document.createElement("li");
      item.textContent = "No active connections.";
      list.append(item);
    }
    for (const { id, kind, name, emailId, expiresAt } of entries) {
      const item = document.createElement("li");
      item.textContent = `${name} · ${kind === "rest" ? "API key" : "MCP"} · ${emailId} · expires ${new Date(expiresAt).toLocaleDateString()} `;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Revoke";
      button.setAttribute("aria-label", `Revoke ${name} for ${emailId}`);
      button.addEventListener("click", async () => {
        button.disabled = true;
        try {
          await request(`/api/integrations/grants/${id}`, { method: "DELETE" });
          await reloadGrants();
          display("Access revoked.");
        } catch (error) {
          display(error.message);
          button.disabled = false;
        }
      });
      item.append(button);
      list.append(item);
    }
  }

  async function showAccount() {
    if (!token) {
      login.hidden = false;
      return;
    }
    let user;
    try {
      user = await request("/api/auth/me");
    } catch {
      token = null;
      login.hidden = false;
      return;
    }
    login.hidden = true;
    account.textContent = `Signed in as ${user.username}`;
    account.hidden = false;
    if (consent) consent.hidden = false;
    if (grants) {
      grants.hidden = false;
      await reloadGrants();
    }
  }

  async function submitForm(event, callback) {
    event.preventDefault();
    const button = event.submitter;
    if (button) button.disabled = true;
    display("");
    try {
      await callback(Object.fromEntries(new FormData(event.currentTarget)));
    } catch (error) {
      display(error.message);
    } finally {
      if (button) button.disabled = false;
    }
  }

  login.addEventListener("submit", (event) =>
    submitForm(event, async (data) => {
      const result = await request("/api/auth/login", { method: "POST", data, authenticated: false });
      token = result.token;
      login.reset();
      await showAccount();
    })
  );

  consent?.addEventListener("submit", (event) =>
    submitForm(event, async (data) => {
      const { redirect } = await request("/api/integrations/consent/approve", { method: "POST", data });
      window.location.replace(redirect);
    })
  );

  deny?.addEventListener("click", async () => {
    try {
      const { redirect } = await request("/api/integrations/consent/deny", {
        method: "POST",
        data: { consent: deny.dataset.consent },
        authenticated: false,
      });
      window.location.replace(redirect);
    } catch (error) {
      display(error.message);
    }
  });

  const create = document.getElementById("create-key");
  create?.addEventListener("submit", (event) =>
    submitForm(event, async (data) => {
      const { token: apiKey, emailId } = await request("/api/integrations/grants", { method: "POST", data });
      document.getElementById("key-output").textContent = `Copy this key for ${emailId}. It is only shown once. ${apiKey}`;
      create.reset();
      await reloadGrants();
      display("API key created.");
    })
  );

  showAccount().catch((error) => display(error.message));
})();
