import { execSync } from 'child_process';
import fs from 'fs';

export function gitCommit(message) {
  try {
    // Check if git is initialized
    let isGitInit = false;
    try {
      execSync('git rev-parse --git-dir', { stdio: 'pipe' });
      isGitInit = true;
    } catch (e) {
      isGitInit = false;
    }

    // Initialize git if not already initialized
    if (!isGitInit) {
      execSync('git init', { stdio: 'pipe' });
      console.log('Initialized new git repository');
    }

    // Stage all changes
    execSync('git add -A', { stdio: 'pipe' });

    // Check if there are any changes to commit
    try {
      const status = execSync('git status --porcelain', { encoding: 'utf8', stdio: 'pipe' }).trim();
      if (!status) {
        console.log('No changes to commit');
        return false;
      }
    } catch (e) {
      // git status might fail in some cases, continue anyway
    }

    // Commit with the provided message
    execSync(`git commit -m "${message}"`, { stdio: 'pipe' });
    console.log(`Committed: ${message}`);
    return true;
  } catch (error) {
    console.error('Git commit error:', error.message);
    return false;
  }
}
