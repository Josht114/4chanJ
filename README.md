# Seen Thread Hider

Chrome extension (Manifest V3) for 4chan.

## Inside threads

- **Hides replies you've already read.** A reply counts as read after it has been on screen for about 1 second. Replies you read during a visit are dimmed, and they're hidden the next time the thread loads. The OP is never hidden.
- **Shows new replies automatically.** It checks the thread's JSON from the 4chan API every 30 seconds (you can change this). If 4chan X's thread updater is running, new replies just appear and are tracked as you read them, with no reload. If new replies are still missing from the page after two checks, it reloads the thread and scrolls to the first unread reply, but only at the moment you switch back to the tab. It never reloads a tab you're looking at; the status bar shows how many are new, and ⟳ reloads right away. It also won't reload while you have a Quick Reply draft or text selected.
- **Read checkbox on every reply.** Each reply's header line has a small **read** checkbox. Ticking it marks that reply and every reply above it as read. Unticking it un-marks just that reply.
- **Auto or manual.** Click the **⚙** cog in the bottom-left bar (or use the popup) to choose between marking replies read *automatically* (after ~1s on screen) or *manually* (only when you tick the checkbox). On board and catalog pages the same cog chooses whether a thread counts as viewed when you scroll past it or only when you open it.
- Opening a thread also counts that thread as viewed for the board/catalog feature below.

## Board index & catalog

- **Hides threads you've already viewed.** In the catalog, a thread only counts as viewed when you open it, so looking over or hovering the grid marks nothing. On the board index it also counts (by default) once it has been on screen for about 1.5 seconds. Threads you view during a visit are dimmed, and they're hidden the next time the page loads.
- **Auto-refreshes when new threads appear.** It checks the board's `catalog.json` from the 4chan API every 60 seconds (you can change this). When there are new threads you haven't seen, the page reloads at the moment you switch back to the tab. It never reloads a tab you're looking at; the status bar shows how many are new, and ⟳ reloads right away. It also won't reload while you have a Quick Reply draft or text selected.
- **Works with 4chan X.** It reads both the native layout and 4chan X's index and catalog. It watches the DOM, so it keeps working when 4chan X rebuilds the page. It doesn't touch 4chan X's own thread hiding.

A small bar in the bottom-left corner shows the status, a **Show viewed (N)** toggle to bring hidden threads back temporarily, ▲/▼ buttons to jump to the top or bottom of the page, a reload-now button, and a minimise button. The ▲/▼ buttons stay visible when the bar is minimised.

## Image hover

Hold the mouse over any thumbnail to see the full image beside the cursor, scaled to fit the window. This works in threads, on the board index, and on catalog thread previews. Videos (webm/mp4) play muted. Clicking a thumbnail in a thread (or on the board index) enlarges it in place instead of opening it in a new tab. Click it again to shrink it back. Videos get playback controls and a **✕ close** link. Ctrl-click or middle-click still opens the file in a new tab. If 4chan's own or 4chan X's image expansion is on, that one handles the click instead. Clicking in the catalog still opens the thread.

It works alongside 4chan X. If you've turned on 4chan X's own Image Hover, or 4chan's built-in "Image hover" setting, it lets that one show instead, so you never get two previews. It can be turned off in the popup.

## Quote hover

Hold the mouse over a `>>123` quote (or a backlink) to see that post beside the cursor. Posts on the page are copied straight from it, including replies you've already read that are hidden. Posts that aren't on the page, such as replies omitted on the board index or posts in other threads, are fetched from the 4chan API.

4chan's own quote preview and 4chan X's take priority when they show something, so you never get two previews. 4chan's built-in one only highlights a post that's already on screen, so in that case this one shows the preview. It can be turned off in the popup.

## Install

1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked** and select this folder (`D:\projects\4chanJ`)

After you edit any file, click the reload icon on the extension's card.

## Settings (toolbar popup)

- Enable or disable the extension
- Turn image hover and quote hover previews on or off
- Turn click-to-enlarge on or off
- Choose auto or manual marking of replies as read
- Turn hiding read replies inside threads on or off, and set how often to check for new replies (minimum 10 seconds)
- Choose what counts as viewed: scrolled past, or opened only
- Dim threads viewed during the current visit
- Turn auto-refresh on or off, and set the check interval (minimum 15 seconds)
- Set how many days to remember viewed threads (default 14)
- Clear history for the current board, or for all boards

History is stored per board in `chrome.storage.local`.
