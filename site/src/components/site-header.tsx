import { track } from "../lib/analytics";
import { githubUrl, otherLocale, withLocale, type HeaderDictionary, type Locale } from "../lib/content";
import { LogoMark } from "./logo";

const headerDocsUrl: Record<Locale, string> = {
  en: "https://niceeval.com/docs/introduction",
  zh: "https://niceeval.com/docs/zh/introduction",
};

export function Header({ locale, t }: { locale: Locale; t: HeaderDictionary }) {
  const nextLocale = otherLocale(locale);
  const startHref = `${withLocale(locale)}#setup`;

  return (
    <header className="topbar shell">
      <a
        className="brand"
        href={withLocale(locale)}
        aria-label="NiceEval home"
        onClick={() => track("Click Home Link", { location: "header" })}
      >
        <LogoMark size={24} />
        <span>NiceEval</span>
      </a>
      <nav className="nav" aria-label={locale === "zh" ? "主导航" : "Primary"}>
        <a href={startHref} onClick={() => track("Click Nav Start")}>
          {t.navStart}
        </a>
        <span aria-current="page">{t.benchmark}</span>
        <a
          href={withLocale(locale, "blog")}
          onClick={() => track("Click Blog Link", { location: "header", locale })}
        >
          {t.blog}
        </a>
        <a
          href={headerDocsUrl[locale]}
          onClick={() => track("Click Docs Link", { location: "header", locale })}
        >
          {t.docs}
        </a>
        <a href={githubUrl} onClick={() => track("Click GitHub Link", { location: "header" })}>
          {t.github}
        </a>
        <a
          className="lang-toggle"
          aria-label={t.languageLabel}
          href={withLocale(nextLocale, "niceeval-eval")}
          hrefLang={nextLocale}
          onClick={() => {
            track("Switch Language", { from: locale, to: nextLocale });
          }}
        >
          <span lang={nextLocale}>{nextLocale === "zh" ? "中文" : "EN"}</span>
        </a>
      </nav>
    </header>
  );
}
