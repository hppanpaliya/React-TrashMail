(() => {
  const login = document.getElementById("login");
  const account = document.getElementById("account");
  const consent = document.getElementById("consent");
  const deny = document.getElementById("deny");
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

  showAccount().catch((error) => display(error.message));
})();
