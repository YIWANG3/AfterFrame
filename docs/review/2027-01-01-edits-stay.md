# 连续编辑第 1 步：改动留得住（2027-01-01）

GPT-6.3-Astra 看的是 `89fec5db3`，只读代码，没有跑。下面每条都对着代码核实过，打勾的已经改好。
设计见 [continuous-editing-design.md](../continuous-editing-design.md) 第 3、9 节。文中路径省略 `apps/desktop/`。

## 丢改动、写错文件

- [x] **1. 换回停在新版本或重绘上的编辑，编辑器会崩**（CONFIRMED，`src/components/EditorOverlay.jsx` 打开后的第一步）。
  照片没有存过的做法时，`editedPhoto()` 去读 `recipe.doc`，而留着的编辑用不到它。改成只有新打开的才算。e2e：「one on a new version of the photo is on that」。
- [x] **2. 换回的照片还没读完就关，漏问**（CONFIRMED，`state/useKeptEdits.js` 的 `unsaved`）。
  这时历史还是空的。改成接上之前按留着的那份算。
- [x] **3. 原文件被换掉，旧改动照样套上去**（CONFIRMED，`state/useEditorOpening.js`）。
  换回之前先看文件的版本。变了或者不见了就不打开，说一声，改动留着；文件换回原样还能接着改。agent 的 `show_in_app` 也会得到原因。在这里覆盖过的照片读的是原图副本，不算。
- [x] **4. 另一张照片存到同一个文件名，前一张仍算存过**（CONFIRMED，`doc/editHistory.js` 的 `noteSaved`）。
  历史记住另存到了哪些文件；有别的写进去，前一张就重新算没存。
- [x] **5. 保护名单漏了软链接和挪过的重绘**（CONFIRMED，`state/useEditorSave.js`、`state/useKeptEdits.js`）。
  覆盖之前也问磁盘是不是同一个文件；图库里现在的路径也进名单。
- [x] **6. 贴纸或 logo 没画上的文件也算存好了**（CONFIRMED，`state/useEditorSave.js`）。
  这样的不算存过，关的时候还会问。

## 画面不对

- [x] **7. 只清除了景深，换走就忘**（CONFIRMED，`state/useKeptEdits.js`）。它不是一步，单独算进「要留」的条件。
- [x] **8. RAW 的 LUT 渲染没回来就换走，回来停在内嵌的 JPEG 上**（CONFIRMED，`features/lut/renderer/useLutSource.js`）。
  记的是「要不要这份渲染」，不再是当时画面上是哪份。

## 退出、关窗口、更新

- [ ] **9. 在第二个窗口取消更新，第一个窗口不再拦**（前半 REFUTED，后半 CONFIRMED，`electron/closing.js`）。
  App 只有一个窗口（`new BrowserWindow` 只在 `electron/appShell.js`），前半碰不到。更新装失败、App 没退是真的：
  - [x] 答应只管这一次，装失败就收回，下次照样问。
- [ ] **10. 有两个窗口时，退出变成只关窗口**（REFUTED）：理由同上，没有第二个窗口。
- [ ] **11. 主进程等的回答可能永远不来**（`electron/closing.js`）
  - [x] 编辑器在被问的同时自己关了：CONFIRMED，等着的直接放行。
  - [ ] 问出去之后页面卡死：不改。卡死时还不知道有没有在写文件，第一次退出先等着；再退一次就不问了，直接退。

## 多问、漏问

- [x] **12. 设置导入完再问，「去那一张」被对话框盖住**（CONFIRMED，`src/components/settings/SettingsTransfer.jsx`）。
  改成开始导入之前问；选了留下，导入就取消，对话框关掉。

## 抢跑

- [x] **13. 换图库的当口还能在编辑器里改**（CONFIRMED）。问完就关编辑器，再换（`openEdits.js` 的 `leaveEdits`）。
- [x] **14. 等模板的时候又开始存或者拖，换照片不再看一眼**（CONFIRMED，`state/useLeaving.js` 的 `settled`）。改成等到都停下。
- [x] **15. 导入 LUT 的途中换走再换回，套到了照片上**（CONFIRMED，`features/lut/renderer/useLutTool.js`）。原来选中的图层不在选中状态，就不自动套。
- [x] **16. 刚点的模板还在等 logo，一关就没了**（CONFIRMED，`state/useLeaving.js`）。先等它，最多一秒。

## 占着不放

- [x] **17. 页面重新加载后，原图副本不删**（CONFIRMED，以前就有，`electron/ipc/overwrite.js`）。
- [x] **18. 只看过的照片也一直记着**（CONFIRMED，`state/useEditorOpening.js`）。

## 单张编辑

- [x] **19. 顶部的「已编辑」和「没存」不是一个意思**（CONFIRMED）。
  现在是一个：另存以后不再写「已编辑」，只改了切图的切法、只切到一个现成的版本也不写。

## 测试太松

- [x] 265 的四张照片像素各不相同，换照片时核对路径和画面。
- [x] 265 补上：存到另一张照片的原文件；正在覆盖时关（一次写失败，一次写成）。218 改成强制关，验的是关掉以后的恢复。
- [x] `useKeptEdits`、`closing`、`updater` 的单测补上读图途中、途中失去应答、装失败。

## 改的时候自己发现的

- [x] 只切到重绘、别的没改，也被当成「没存」：比的时候把「有哪些版本」也算进去了（`doc/editHistory.js` 的 `isSamePicture`）。

## 第二轮

看的是改完上面这些之后的 `44a93c298`，同样只读代码。

- [x] **1. 停在新版本上换走，原图被换掉，撤销会把旧改动套到新原图上**（CONFIRMED，`state/useKeptEdits.js` 的 `whyNot`）。
  有哪一步在原图上，就连原图一起查。版本也改成等当前这张能离开之后再查（`state/useEditorOpening.js`），先查后等会漏。
- [x] **2. 覆盖时模板的 logo 读不到，仍算存好了**（CONFIRMED，`render/saveDocument.js` 的 `leftOut`）。
  覆盖照旧不提示，但结果里带上 `logosLeftOut`，存的那边据此不算存过。
- [x] **3. 没写全的文件盖掉自己上一份副本，那份仍算存过**（CONFIRMED，`state/useEditorSave.js` 的 `wrote`、`doc/editHistory.js`）。
  写进哪个文件，就先让记在那个文件上的全部作废，写全了才重新记。没写全的覆盖，连「打开时的样子」也不再算在文件里。
- [x] **4. 切图写到一半失败，已经被盖掉的那几张仍算存过**（CONFIRMED，`state/useEditorSave.js` 的 `writeSlices`）。
  写完几张就作废几张。
- [ ] **5. 只清除了景深，关的时候不问**（CONFIRMED，不改）。
  景深不是编辑里的一步：不能撤销，从来不标「已编辑」（e2e 135 写明了）。丢掉的只是一次点击，重新点一下就有；为它多问一次不值得。换走再换回仍然留着。
- [x] **6. 换图库的途中还能再打开编辑器，随后被关掉**（CONFIRMED，`openEdits.js` 的 `withoutEditor`）。
  换的这段时间不让打开，界面、快捷键和 `show_in_app` 走的是同一个判断（`App.jsx` 的 `watchPlace`）。
- [x] **7. 退出时选另存为，同时又开始切图，不再等**（CONFIRMED，`state/useLeaving.js`）。另存完再看一遍有没有在写的。
- [x] **8. 第一张没存的打不开，后面的都去不了**（CONFIRMED，`state/useEditorOpening.js` 的 `show`）。挨个试，去第一张打得开的。
- [x] **9. 换回的照片还在读，这时粘贴，随后不见了**（CONFIRMED，以前就有，`doc/editHistory.js` 的 `paste`）。还没开始编辑就不粘贴。

没有把握的两条，都不改：

- [ ] 覆盖过的照片如果是软链接，之后改了指向，再覆盖写的是旧的目标。它自己也没确认图库里会留着这样的路径。
- [ ] 复制过大图层的照片收起来以后，各自留着一份剪贴板。

265 第一条在本机失败过一次：换回 `boat.jpg` 时文字不在。之后约 70 遍没有再出现，两边都没找到能成立的时序。测试里已经加上离开前后的完整对照，再失败能看出丢在哪一步。
