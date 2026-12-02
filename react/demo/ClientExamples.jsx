import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import popupHtml from "../../extension/popup.html?raw";
import popupCss from "../../extension/popup.css?raw";
import icon from "../../extension/icon.png?inline";
import { copyText } from "../src/utils/clipboard";
import { inboxPath, watchPath } from "../src/utils/routes";
import fixtures from "./fixtures.json";

const { address, messages: [message] } = fixtures.inboxes[0];
const messagePath = `${inboxPath(address)}/${message._id}`;
const search = message.subject.split(" ").slice(-2).join(" ");
const sampleResult = {
  inbox: address,
  messages: [{
    id: "665a57f14f44f189a56218ad",
    subject: message.subject,
    from: `${message.sender} <${message.senderAddress}>`,
    date: new Date(Date.now() - message.receivedHoursAgo * 3_600_000).toISOString(),
    read: Boolean(message.readStatus),
  }],
  nextBefore: null,
};

const popupPreview = document.createElement("template");
popupPreview.innerHTML = popupHtml;
const popup = popupPreview.content.querySelector("main");
popup.querySelector("img").src = icon;
popup.querySelector("#origin").defaultValue = "https://mail.demo.example";
popup.querySelector("#domain").defaultValue = address.split("@")[1];
popup.querySelector("#origin").readOnly = true;
popup.querySelector("#domain").readOnly = true;
popup.querySelector("#generator button").type = "button";
const popupDocument = `<!doctype html><html lang="en"><meta charset="utf-8"><style>${popupCss}
body { width: 100%; }
.actions > * { min-width: 0; text-align: center; }
</style>${popup.outerHTML}</html>`;

const heading = "text-sm font-semibold text-ink";
const code = "mt-1 overflow-x-auto rounded-lg bg-base px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]";
const exampleLink = "inline-flex min-h-9 items-center text-accent underline focus-ring";

export default function ClientExamples() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();

  function connectPopup(event) {
    const frame = event.currentTarget;
    const doc = frame.contentDocument;
    const result = doc?.getElementById("result");
    if (!result) return;
    const status = doc.getElementById("status");
    const generated = doc.getElementById("address");
    const inbox = doc.getElementById("inbox");
    const resize = () => { frame.style.height = doc.body.scrollHeight + "px"; };
    resize();

    doc.querySelector("#generator button").onclick = () => {
      generated.value = address;
      inbox.href = "#" + inboxPath(address);
      inbox.removeAttribute("target");
      result.hidden = false;
      resize();
      generated.focus();
    };
    inbox.onclick = click => {
      click.preventDefault();
      navigate(inboxPath(address));
    };
    doc.getElementById("copy").onclick = async () => {
      status.textContent = await copyText(address) ? "Copied." : "Could not copy address.";
      resize();
    };
  }

  return (
    <details className="basis-full text-xs text-muted" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="w-fit cursor-pointer rounded py-2 text-accent focus-ring">Client examples</summary>
      {open && (
        <div className="mt-1 grid gap-4 pb-3 sm:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
          <section>
            <h2 className={heading}>Browser extension</h2>
            <iframe
              title="Sample browser extension popup"
              sandbox="allow-same-origin"
              className="mt-2 block w-full max-w-[340px] rounded-lg border border-hairline"
              srcDoc={popupDocument}
              onLoad={connectPopup}
            />
          </section>
          <div className="grid min-w-0 gap-4">
            <section>
              <h2 className={heading}>REST and MCP</h2>
              <p className="mt-1">List messages in the sample inbox.</p>
              <dl className="mt-2 space-y-2">
                <div>
                  <dt className="font-medium text-ink">REST request</dt>
                  <dd><pre className={code}>{`GET /api/integrations/messages?search=${encodeURIComponent(search)}&limit=1`}</pre></dd>
                </div>
                <div>
                  <dt className="font-medium text-ink">MCP tool and arguments</dt>
                  <dd><pre className={code}>{`list_messages(${JSON.stringify({ search, limit: 1 })})`}</pre></dd>
                </div>
                <div>
                  <dt className="font-medium text-ink">Sample result</dt>
                  <dd><pre className={code}>{JSON.stringify(sampleResult, null, 2)}</pre></dd>
                </div>
              </dl>
            </section>
            <section>
              <h2 className={heading}>Installed app notification</h2>
              <div className="mt-2 flex items-start gap-2 rounded-lg border border-hairline bg-raised px-3 py-2">
                <img src={icon} alt="" width="24" height="24" className="mt-0.5 rounded" />
                <div>
                  <p className="font-medium text-ink">New mail</p>
                  <p>Open React Trash Mail to read your message.</p>
                  <Link className={exampleLink} to={messagePath}>Open sample message</Link>
                </div>
              </div>
              <Link className={exampleLink} to={watchPath(address)}>Try the Watch reader</Link>
            </section>
          </div>
        </div>
      )}
    </details>
  );
}
