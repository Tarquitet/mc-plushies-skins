// Idiomas 100% desde src/i18n/*.json: agrega un archivo y el idioma existe.
export type Dictionary = Record<string, string>;
export type Locale = string;

const files = import.meta.glob('./i18n/*.json', { eager: true, import: 'default' }) as Record<string, Dictionary>;
export const dictionaries: Record<string, Dictionary> = {};
for (const [path, dict] of Object.entries(files)) {
  dictionaries[path.split('/').pop()!.replace('.json', '')] = dict;
}
export const locales = Object.keys(dictionaries);
export const defaultLocale: Locale = dictionaries['es'] ? 'es' : locales[0];

export function useTranslations(locale: Locale) {
  return (key: string): string =>
    dictionaries[locale]?.[key] ?? dictionaries[defaultLocale]?.[key] ?? key;
}