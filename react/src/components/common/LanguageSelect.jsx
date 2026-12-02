import { useLocale } from "../../context/LocaleContext";
import Select from "../ui/Select";

export default function LanguageSelect({ compact = false }) {
  const { locale, setLocale, t } = useLocale();
  return (
    <Select
      label={compact ? undefined : t("Language")}
      aria-label={compact ? t("Language") : undefined}
      className="w-fit min-w-28"
      value={locale}
      onChange={(event) => setLocale(event.target.value)}
    >
      <option value="en" lang="en">English</option>
      <option value="es" lang="es">Español</option>
    </Select>
  );
}
