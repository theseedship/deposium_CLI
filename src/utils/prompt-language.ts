import chalk from 'chalk';
import inquirer from 'inquirer';
import { tr } from './i18n';

type Prompt = (config: { theme?: object }, context?: object) => Promise<unknown>;

/** What the prompt library writes itself: the keys below a menu, "yes" and "no". */
const themes = {
  select: () => ({
    style: {
      keysHelpTip: (keys: [key: string, action: string][]) =>
        keys
          .map(([key, action]) => `${chalk.bold(key)} ${chalk.dim(tr(action))}`)
          .join(chalk.dim(' • ')),
    },
  }),
  confirm: () => ({
    keywords: {
      yes: tr('Yes'),
      no: tr('No'),
      error: ({ yes, no }: { yes: string; no: string }) =>
        tr('Answer with "{0}" or "{1}"', yes, no),
    },
  }),
};

/** Ask in the chosen language. It is read at each question: the settings can change it. */
export function localizePrompts(): void {
  for (const [type, theme] of Object.entries(themes)) {
    const prompt = inquirer.prompt.prompts[type] as Prompt;
    inquirer.prompt.registerPrompt(type, ((config, context) =>
      prompt({ ...config, theme: { ...theme(), ...config.theme } }, context)) as Prompt);
  }
}
