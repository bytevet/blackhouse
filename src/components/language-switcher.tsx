import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import { LanguagesIcon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface LangOption {
  code: string;
  label: string;
}

const LANGUAGES: LangOption[] = [
  { code: "en", label: "English" },
  { code: "zh-CN", label: "中文" },
];

/**
 * Locale picker. Persists through the browser-language-detector's
 * localStorage cache, so a refresh keeps the selection.
 *
 * A menu rather than a `Select`: choosing a language is an action, not a form
 * value to submit. The trigger matches `ThemeToggle`, which it always sits
 * beside.
 */
export function LanguageSwitcher() {
  const { i18n, t } = useTranslation();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label={t("nav.language")} />}
      >
        <HugeiconsIcon icon={LanguagesIcon} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-36">
        <DropdownMenuRadioGroup
          value={i18n.resolvedLanguage}
          onValueChange={(code: string) => void i18n.changeLanguage(code)}
        >
          {LANGUAGES.map((lang) => (
            <DropdownMenuRadioItem key={lang.code} value={lang.code}>
              {lang.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
