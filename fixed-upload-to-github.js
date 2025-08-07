const express = require('express');
const axios = require('axios');
const simpleGit = require('simple-git');
const inquirer = require('inquirer');
const fs = require('fs');
const path = require('path');

// Fix for open module (supports both ESM and CJS)
let open;
try {
  open = require('open').default || require('open');
} catch (e) {
  console.error("🚫 'open' package not found. Run: npm install open");
  process.exit(1);
}

// OAuth App credentials (set your own if publishing publicly)
const CLIENT_ID = 'Ov23liqQvPAWWmOeDPj6';
const CLIENT_SECRET = '34b0f57b6bb113c2ad646a63850bb75b9969fe55';
const REDIRECT_URI = 'http://localhost:3000/callback';

async function authenticateWithGitHub() {
  return new Promise((resolve, reject) => {
    const app = express();
    const server = app.listen(3000, () => {
      console.log('🔐 Waiting for GitHub authentication...');
    });

    app.get('/callback', async (req, res) => {
      const code = req.query.code;
      try {
        const tokenRes = await axios.post(
          'https://github.com/login/oauth/access_token',
          {
            client_id: CLIENT_ID,
            client_secret: CLIENT_SECRET,
            code,
            redirect_uri: REDIRECT_URI,
          },
          {
            headers: { Accept: 'application/json' },
          }
        );

        const accessToken = tokenRes.data.access_token;

        // Show authenticated user
        const userRes = await axios.get('https://api.github.com/user', {
          headers: { Authorization: `token ${accessToken}` },
        });
        console.log(`✅ Logged in as: ${userRes.data.login}`);

        res.send('✅ Authentication successful! You can close this tab.');
        server.close();
        resolve(accessToken);
      } catch (err) {
        console.error('❌ Error getting access token:', err.message);
        res.send('❌ Authentication failed.');
        server.close();
        reject(err);
      }
    });

    open(`https://github.com/login/oauth/authorize?client_id=${CLIENT_ID}&redirect_uri=${REDIRECT_URI}&scope=repo`);
  });
}

async function createGitHubRepo(token, name, isPrivate) {
  try {
    const res = await axios.post(
      'https://api.github.com/user/repos',
      { name, private: isPrivate },
      {
        headers: {
          Authorization: `token ${token}`,
          Accept: 'application/vnd.github.v3+json',
        },
      }
    );

    return res.data.clone_url;
  } catch (err) {
    if (err.response && err.response.status === 422) {
      throw new Error('❌ A repository with that name already exists on your account.');
    } else {
      throw new Error(err.message);
    }
  }
}

async function chooseLicense(token) {
  const licenseChoices = ['mit', 'apache-2.0', 'gpl-3.0', 'unlicense', 'none'];

  const { license } = await inquirer.prompt([
    {
      type: 'list',
      name: 'license',
      message: 'Choose a license:',
      choices: licenseChoices,
    },
  ]);

  if (license === 'none') return 'None';

  try {
    const res = await axios.get(`https://api.github.com/licenses/${license}`, {
      headers: {
        Authorization: `token ${token}`,
        Accept: 'application/vnd.github.v3+json',
      },
    });

    fs.writeFileSync('LICENSE', res.data.body);
    return res.data.spdx_id;
  } catch (err) {
    console.error('⚠️ Failed to fetch license:', err.message);
    return 'None';
  }
}

function createReadme(projectName, license) {
  const content = `# ${projectName}\n\nThis project is licensed under the ${license} license.`;
  fs.writeFileSync('README.md', content);
}

async function run() {
  const git = simpleGit();
  const accessToken = await authenticateWithGitHub();

  const { repoName, visibility } = await inquirer.prompt([
    {
      type: 'input',
      name: 'repoName',
      message: 'Enter GitHub repository name:',
    },
    {
      type: 'list',
      name: 'visibility',
      message: 'Choose visibility:',
      choices: ['public', 'private'],
    },
  ]);

  let cloneUrl;
  try {
    cloneUrl = await createGitHubRepo(accessToken, repoName, visibility === 'private');
  } catch (err) {
    console.error(err.message);
    return;
  }

  const license = await chooseLicense(accessToken);
  createReadme(repoName, license);

  const isGitRepo = fs.existsSync('.git');
  if (isGitRepo) {
    const { reuse } = await inquirer.prompt([
      {
        type: 'confirm',
        name: 'reuse',
        message: '⚠️ This folder is already a Git repo. Do you want to reuse it?',
      },
    ]);
    if (!reuse) {
      console.log('❌ Operation cancelled by user.');
      return;
    }

    const remotes = await git.getRemotes(true);
    if (remotes.some(r => r.name === 'origin')) {
      await git.removeRemote('origin');
    }
  } else {
    await git.init();
  }

  await git.addRemote('origin', cloneUrl);

  const branches = await git.branchLocal();
  if (!branches.all.includes('main')) {
    await git.checkoutLocalBranch('main');
  } else {
    await git.checkout('main');
  }

  await git.add('.');
  await git.commit('Initial commit');
  try {
    await git.push('origin', 'main', { '--set-upstream': null });
    console.log(`🚀 Project pushed to GitHub: ${cloneUrl}`);
    open(cloneUrl);
  } catch (err) {
    console.error('❌ Unexpected error pushing to GitHub:', err.message);
  }
}

run();
