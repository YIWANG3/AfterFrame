const { test, expect } = require('@playwright/test');
const { launchApp, closeApp } = require('./helpers/app');
const { exerciseFolderOrder, exerciseFolderSearchAndSort } = require('./helpers/folder-order');

test('folder drag ordering persists and remains separate from photo drops', async () => {
  const { app, window, userDataDir } = await launchApp({ testName: 'folder-order' });
  try {
    await expect(window.locator('[data-gallery-item="true"]').first()).toBeVisible({ timeout: 15000 });
    // Room for the collections: a row near the sidebar's foot is in a drag's
    // auto-scroll band (32pt at either end), and a drop before it, on a sidebar
    // that scrolls under the pointer, becomes a drop into it. The CI machine's
    // screen leaves a window 684pt tall, so the entries above are put away
    // (Settings › General › Sidebar) and the drops land where they aim.
    await window.evaluate(() => localStorage.setItem('afterframe.pref.sidebar.hidden',
      JSON.stringify(['recent', 'rated', 'lookalikes', 'discover', 'stickers', 'people', 'tags', 'stats'])));
    await window.reload();
    await expect(window.locator('[data-gallery-item="true"]').first()).toBeVisible({ timeout: 15000 });
    await exerciseFolderOrder(window, { reload: true });
    await exerciseFolderSearchAndSort(window);
  } finally {
    await closeApp(app, userDataDir);
  }
});
