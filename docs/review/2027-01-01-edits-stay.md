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

## 第三轮

看的是补了关机、「不等了」之后的 `ae90407d8`，同样只读代码。14 条都成立，都改了（第 9 条只改了一半，见那条）。

- [x] **1. Windows 关机时，正在打的字直接没了**（CONFIRMED，`state/useLeaving.js`、`state/useLayerCanvas.js`）。
  打到一半的字、还在等 logo 或字体的模板都算「有东西可丢」。e2e 265 在 Windows 上边打字边发关机的询问。数字框里打到一半的数字不算。
- [x] **2. 从询问里点另存为，选文件前后查磁盘时卡住，就退不出去**（CONFIRMED，`state/useLeaving.js` 的 `written`、`src/exports/presets.js`）。
  从按下起就算在写，只有系统对话框和它自己的询问开着时不出等待框。切图选完目录就不再算「开着对话框」。
- [x] **3. 答应更新以后继续改，窗口关的时候不再问**（CONFIRMED，`src/components/settings/AboutSettings.jsx`、`electron/updater.js`）。
  「重启以更新」改成和换图库一样，先问、先关编辑器，再装；之后又打开编辑器改的，关窗口时照样问。问的时候更新自己失败了，就不装。
- [x] **4. 点了「不等了」，那次写入盖掉的别人的副本仍算存过**（CONFIRMED，`state/useEditorSave.js` 的 `letGoOfWrites`）。
  不等的那一刻就不再算。只比路径，不问磁盘，因为不回话的可能就是它。
- [x] **5. 主进程切图写到一半失败，已经盖掉的仍算存过**（CONFIRMED，`state/useEditorSave.js` 的 `writeSlices`）。
  失败了就把这一组的文件都不算，不去猜写到第几张。
- [x] **6. 换了图库，旧图库的文件写完以后登记进新图库**（CONFIRMED，以前就有，`electron/ipc/assets.js`）。
  存的时候带上图库的路径，换了就不登记，并说明「没进图库」。
- [x] **7. 新图库的信息还没读全时打开照片，随后被关掉**（CONFIRMED，`src/App.jsx`）。
  换之前已经问过、关过编辑器，换完不再关一次。换之前就在找的那张，换完不打开。
- [x] **8. 撤销回原图后，重做会回到的那个版本被换掉，没查出来**（CONFIRMED，`state/useKeptEdits.js` 的 `whyNot`）。
  每一步用到的图都查。
- [x] **9. 点了「不等了」，「另存为」和「去那一张」点了没用**（CONFIRMED，`state/useLeaving.js`）。
  这时只剩「不存」和「取消」。一直不结束的那次写入占着保存，要重开 App 才能再存，以前就是这样；排队留给第 2 个 PR。
- [x] **10. 取消覆盖以后，主进程以为还有没存的**（CONFIRMED，`state/useLeaving.js`）。
  除了每次重画，另外每 250 毫秒核对一次。
- [x] **11. 等待框和系统对话框、覆盖确认叠在一起**（CONFIRMED，`state/useLeaving.js` 的 `written`）。见第 2 条。
- [x] **12. 换回一张照片，查文件的时候新开始的操作被丢掉**（CONFIRMED，`state/useEditorOpening.js`）。查完再等一次。
- [x] **13. 不等了以后，定时查看一直在跑**（CONFIRMED，`state/useLeaving.js`）。问题一结束就停；不要了的打开请求也不再等。
- [x] **14. 在图库列表里找搬走的图库，取消了也已经关掉编辑器**（CONFIRMED，`electron/catalogHistory.js`）。
  先选好、答完网络盘的提醒，再问编辑器，最后才换。

测试的缺口补了：Windows 上存过以后、打字的时候；卡住以后不再给「另存为」；换图库以后才写完；信息没读全就打开照片；更新先问再关；图库列表的两步。没补的：230 只记调用的名字，参数由 265 和单测核对。

- [ ] 没有把握的一条：写到一半的临时文件在断开的网盘上时，退出会同步去删它（`electron/main.js` 的 `will-quit`），系统可能让它等一会儿。
  以前就是这样，这个 PR 没有动。要用真的断开的网盘才能验证，没有验证。

## 第四轮

看的是 `84cf0a321`。第三轮的 14 条逐条核对过，13 条确认修好，第 4 条漏了一种情况，这是唯一必须改的。

- [x] **覆盖原图时撤销，再点「不等了」，不问就关掉**（CONFIRMED，`state/useEditorSave.js`）。
  裁剪、覆盖，还在写的时候撤销回原样：编辑器以为原图就是这个样子，没有东西可丢，而文件写完是裁剪过的。
  现在点「不等了」时，正在被覆盖的原图也不算有这份改动；从备份原图开始，到写完、记好为止，都算正在写。
  写失败的话不恢复旧记录：原图其实没变，会多问一次，不会少问。e2e 265 和单测各补了一条。

评审说以后再说、不影响合并的几条：

- [x] 文件写完、核对其他副本时卡住，再点「不等了」会漏掉后面的同名副本。上面那条的改法一起修了。
- [ ] 新图库的照片已经显示、信息还没返回时就另存，可能带着旧图库的路径：文件写好了，没进图库，会提示。
- [ ] 刚核对完图库、登记命令还没发出时换图库，仍可能登记到新图库。以前就有，现在时间窗小得多。
- [ ] 版本文件搬过位置，撤销、换走以后它又被替换，重做时查的可能是旧路径。
- [x] 从两个入口同时换图库，先选的可能后到，又切一次。这道检查原来就有，是第三轮第 14 条拆成两步时丢掉的，已补回。

## 第五轮

看的是 `7e8fd8274`。第四轮那条确认修好，又找出两条必须改的。

- [x] **1. 切图点了「替换」、还在检查文件时撤销，再点「不等了」，不问就关掉**（CONFIRMED，`state/useSplitExport.js`）。
  和第四轮那条同一类，只是早一步。切图在编辑器关了以后也会写完，所以从「替换」起就算正在写。
  另存为、覆盖在这之前关掉就不写了，没有这个问题。e2e 265 卡住检查文件那一步，走了一遍。
- [x] **2. 换回一张照片，图片还在加载时改的东西会丢**（CONFIRMED，`components/RightCard.jsx`、`layers/LayersPanel.jsx`）。
  加载完才恢复历史，在那之前改的是一份空白的编辑。不只圆角：背景、边框、滤镜、图层都一样；打开新照片、再次编辑存过的文件也一样，这两种以前就有。
  现在恢复之前，右边的面板和图层列表不接受操作，图层的快捷键也不起作用，样子不变。e2e 265 拖住图片解码，走了一遍。

以后再说：

- [ ] 切图不让盖的文件里，没有单独算上正在再次编辑的那个文件。要那个文件正好叫切图自动起的名字才会碰到。
