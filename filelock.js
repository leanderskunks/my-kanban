import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import lockfile from 'proper-lockfile';

// Get the directory of this script (works with ES modules)
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const kanbanPath = path.join(__dirname, 'kanban.json');
const lockPath = `${kanbanPath}.lock`;

export function readKanban() {
  try {
    if (!fs.existsSync(kanbanPath)) {
      return null;
    }
    const data = fs.readFileSync(kanbanPath, 'utf8');
    return JSON.parse(data);
  } catch (error) {
    console.error('Error reading kanban.json:', error.message);
    return null;
  }
}

export async function writeKanban(data) {
  // Optimized for responsiveness - reduced retries since we're not in high-contention environment
  const maxRetries = 5;  // Reduced from 20
  let retryDelay = 50;   // Reduced from 100ms

  // Ensure directory exists (should always exist, but be safe)
  const dir = path.dirname(kanbanPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      // Use simpler lock options that work better on Windows
      await lockfile.lock(lockPath, { retries: { limit: 2, minTimeout: 20, factor: 2 } });
      
      try {
        fs.writeFileSync(kanbanPath, JSON.stringify(data, null, " "), 'utf8');
        return true;
      } finally {
        await lockfile.unlock(lockPath);
      }
    } catch (error) {
      if (attempt === maxRetries) {
        // Fallback: write without lock if all retries fail
        try {
          fs.writeFileSync(kanbanPath, JSON.stringify(data, null, " "), 'utf8');
          console.warn(`Lock failed after ${maxRetries} attempts - wrote anyway`);
          return true;
        } catch (fallbackError) {
          throw new Error(`Failed to write: ${error.message}, fallback: ${fallbackError.message}`);
        }
      }
      // Exponential backoff
      retryDelay = Math.min(retryDelay * 2, 1000); // Cap at 1s
      await new Promise(resolve => setTimeout(resolve, retryDelay));
    }
  }
  
  return false;
}
