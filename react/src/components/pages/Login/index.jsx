import { useLocale } from "../../../context/LocaleContext";
import { useState } from "react";
import { Link } from "react-router-dom";
import { motion, useReducedMotion } from "framer-motion";
import { LogIn, Eye, EyeOff, AlertCircle } from "lucide-react";
import api from "../../../api";
import { useAuth } from "../../../context/AuthContext";
import { useAuthMethodConfig } from "../../../hooks/useAuthMethodConfig";
import Input from "../../ui/Input";
import Button from "../../ui/Button";
import IconButton from "../../ui/IconButton";

const Login = () => {
  const { t } = useLocale();
  const { demo, login, loginWithPasskey } = useAuth();
  const [username, setUsername] = useState(demo ? "studio-admin" : "");
  const [password, setPassword] = useState(demo ? "sample-password" : "");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const passkeyConfig = useAuthMethodConfig("/api/auth/passkeys/config");
  const ssoConfig = useAuthMethodConfig("/api/auth/sso/config");
  const reduceMotion = useReducedMotion();

  const signIn = async (action) => {
    setError("");
    setSubmitting(true);
    try {
      const result = await action();
      if (!result.success) {
        setError(result.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const startSso = () => signIn(async () => {
    try {
      if (demo) return login();
      const { data } = await api.post("/api/auth/sso/login/start");
      window.location.assign(data.redirectUrl);
      return { success: true };
    } catch (failure) {
      return { success: false, message: failure.response?.data?.error || "Could not start team SSO. Try again or use your password." };
    }
  });

  return (
    <div className="mx-auto w-full max-w-sm px-4 pt-10 sm:pt-16">
      <motion.div
        initial={reduceMotion ? { opacity: 1 } : { opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: "easeOut" }}
        className="glass rounded-3xl p-6 shadow-card sm:p-8"
      >
        <div className="flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-card">
            <LogIn aria-hidden="true" className="h-5 w-5" />
          </div>
          <h1 className="mt-4 text-xl font-semibold text-ink">{t("Welcome Back")}</h1>
          <p className="mt-1 text-[13px] text-muted">{t("Sign in to access your disposable emails")}</p>
        </div>

        {error && (
          <motion.div
            initial={reduceMotion ? {} : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            className="overflow-hidden"
            role="alert"
          >
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2.5 text-[13px] text-danger">
              <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
              {t(error)}
            </div>
          </motion.div>
        )}

        <form onSubmit={(event) => {
          event.preventDefault();
          void signIn(() => login(username, password));
        }} noValidate className="mt-6 flex flex-col gap-4">
          <Input
            label={t("Username")}
            id="username"
            name="username"
            autoComplete={demo ? "off" : "username"}
            readOnly={demo}
            required
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
          <Input
            label={t("Password")}
            id="password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete={demo ? "off" : "current-password"}
            readOnly={demo}
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            trailing={
              <IconButton label={t(showPassword ? "Hide password" : "Show password")} size="sm" onClick={() => setShowPassword((prev) => !prev)}>
                {showPassword ? <EyeOff /> : <Eye />}
              </IconButton>
            }
          />
          <Button type="submit" variant="primary" size="lg" disabled={submitting} className="mt-1 w-full">
            {t(submitting ? "Signing in…" : "Sign In")}
          </Button>
        </form>
        {passkeyConfig?.enabled && (demo || window.PublicKeyCredential) && (
          <Button disabled={submitting} className="mt-3 w-full" onClick={() => signIn(loginWithPasskey)}>{t("Sign in with a passkey")}</Button>
        )}

        {ssoConfig?.enabled && (
          <Button disabled={submitting} className="mt-3 w-full" onClick={startSso}>Sign in with team SSO</Button>
        )}

        <p className="mt-5 text-center text-[13px] text-muted">
          {t("Don't have an account?")}{" "}
          <Link to="/signup" className="font-medium text-accent hover:underline focus-ring rounded">
            {t("Sign Up")}
          </Link>
        </p>
        <p className="mt-2 text-center text-[13px]">
          <a href="/demo/" className="rounded font-medium text-accent hover:underline focus-ring">{t("Try the demo")}</a>
        </p>
      </motion.div>
    </div>
  );
};

export default Login;
