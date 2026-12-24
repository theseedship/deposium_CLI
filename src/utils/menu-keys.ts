import chalk from 'chalk';
import inquirer from 'inquirer';
import { printKeys, revokeKey } from '../commands/api-keys';
import { printConnectedKey } from '../commands/auth';
import { promptApiKey, validateApiKeyWithServer } from './auth';
import { initializeCommand } from './command-helpers';
import { getApiKey, getBaseUrl, getConfig, setApiKey } from './config';
import { tr } from './i18n';
import { readConnectedKey } from './key-rights';

/** The new key replaces the saved one only once the server accepts it. */
async function changeKey(): Promise<void> {
  if (process.env.DEPOSIUM_API_KEY?.trim()) {
    console.log(
      chalk.yellow(tr('The key comes from DEPOSIUM_API_KEY. Change or unset this variable.'))
    );
    return;
  }
  const apiKey = await promptApiKey();
  if (!(await validateApiKeyWithServer(getBaseUrl(getConfig()), apiKey))) {
    console.log(chalk.red(tr('The server refused this key. The former one is kept.')));
    return;
  }
  setApiKey(apiKey);
  console.log(chalk.green(tr('✅ Key replaced.')));
}

/** "API key" in the menu: what the key can do, change it, list and revoke. */
export async function openKeys(): Promise<void> {
  if (!getApiKey() && !process.env.DEPOSIUM_API_KEY?.trim()) await changeKey();
  while (true) {
    const { client, config, baseUrl } = await initializeCommand();
    const apiKey = config.apiKey ?? '';
    console.log('');
    printConnectedKey(await readConnectedKey(client, baseUrl, apiKey), false);
    const { action } = await inquirer.prompt<{ action: string }>([
      {
        type: 'select',
        name: 'action',
        loop: false,
        message: tr('API key:'),
        choices: [
          { value: 'list', name: tr('See all my keys and their rights') },
          { value: 'change', name: tr('Use another key here') },
          { value: 'revoke', name: tr('Revoke a key') },
          { value: 'back', name: tr('Back') },
        ],
      },
    ]);
    if (action === 'back') return;
    if (action === 'list') printKeys(await client.listApiKeys(), apiKey);
    else if (action === 'change') await changeKey();
    else await revokeKey(client, apiKey);
  }
}
