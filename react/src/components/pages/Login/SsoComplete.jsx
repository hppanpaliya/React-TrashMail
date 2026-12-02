import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import api from "../../../api";
import { useAuth } from "../../../context/AuthContext";

export default function SsoComplete() {
  const [params] = useSearchParams();
  const isLink = params.get("link") === "1";
  const [error, setError] = useState(params.has("error") ? "Team SSO could not be completed." : "");
  const { loading, token, completeSsoLogin } = useAuth();
  const navigate = useNavigate();
  const started = useRef(false);

  useEffect(() => {
    if (loading || error || started.current) return;
    started.current = true;

    async function finish() {
      if (isLink) {
        if (!token) {
          setError("Sign in to React Trash Mail before linking your team account.");
          return;
        }
        await api.post("/api/auth/sso/link/finish");
        navigate("/settings", { replace: true });
        return;
      }
      if (token) {
        setError("You are already signed in to React Trash Mail.");
        return;
      }
      const result = await completeSsoLogin();
      if (result.success) navigate("/", { replace: true });
      else setError(result.message);
    }

    finish().catch((failure) => setError(failure.response?.data?.error || "Team SSO could not be completed."));
  }, [loading, token, isLink, error, completeSsoLogin, navigate]);

  return (
    <section className="mx-auto max-w-md px-5 py-12">
      <h1 className="text-xl font-semibold text-ink">Team SSO</h1>
      {error ? (
        <>
          <p className="my-3 text-sm text-danger" role="alert">{error}</p>
          <Link to={token ? "/settings" : "/login"} className="rounded font-medium text-accent underline focus-ring">{token ? "Back to settings" : "Back to sign-in"}</Link>
        </>
      ) : <p className="mt-3 text-sm text-muted" role="status">Completing team SSO…</p>}
    </section>
  );
}
