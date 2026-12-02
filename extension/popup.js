const form = document.querySelector("#generator");
const originInput = document.querySelector("#origin");
const domainInput = document.querySelector("#domain");
const result = document.querySelector("#result");
const addressInput = document.querySelector("#address");
const inbox = document.querySelector("#inbox");
const status = document.querySelector("#status");
const savedKey = "jsmails-address";

function parseOrigin(value) {
  const url = new URL(value);
  if (!/^https?:$/.test(url.protocol) || url.href !== url.origin + "/") {
    throw new Error("Expected an HTTP or HTTPS site origin");
  }
  return url.origin;
}

function validDomain(domain) {
  const labels = domain.split(".");
  return domain.length <= 241 &&
    labels.length > 1 &&
    /^(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(labels.at(-1)) &&
    labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

function showAddress(origin, domain, username) {
  const address = username + "@" + domain;
  originInput.value = origin;
  domainInput.value = domain;
  addressInput.value = address;
  inbox.href = origin + "/inbox/" + encodeURIComponent(address);
  result.hidden = false;
}

try {
  const saved = JSON.parse(localStorage.getItem(savedKey));
  if (saved && validDomain(saved.domain) && /^[a-f0-9]{12}$/.test(saved.username)) {
    showAddress(parseOrigin(saved.origin), saved.domain, saved.username);
  }
} catch {
  // A missing or invalid saved configuration should leave the form usable.
}

for (const input of [originInput, domainInput]) {
  input.addEventListener("input", () => {
    input.setCustomValidity("");
    result.hidden = true;
    status.textContent = "";
  });
}

form.addEventListener("submit", event => {
  event.preventDefault();
  let origin;
  try {
    origin = parseOrigin(originInput.value.trim());
  } catch {
    originInput.setCustomValidity("Enter your HTTP or HTTPS site URL without a path, query, or credentials.");
    originInput.reportValidity();
    return;
  }

  const domain = domainInput.value.trim().toLowerCase();
  if (!validDomain(domain)) {
    domainInput.setCustomValidity("Enter a mail domain like example.com.");
    domainInput.reportValidity();
    return;
  }

  const random = crypto.getRandomValues(new Uint8Array(6));
  const username = Array.from(random, byte => byte.toString(16).padStart(2, "0")).join("");
  showAddress(origin, domain, username);
  status.textContent = "Address generated.";
  try {
    localStorage.setItem(savedKey, JSON.stringify({ origin, domain, username }));
  } catch {
    status.textContent = "Address generated for this session. Settings could not be saved.";
  }
});

document.querySelector("#copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(addressInput.value);
    status.textContent = "Address copied.";
  } catch {
    addressInput.focus();
    addressInput.select();
    status.textContent = "Could not copy automatically. Copy the selected address.";
  }
});
