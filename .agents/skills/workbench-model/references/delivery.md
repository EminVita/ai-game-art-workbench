# 导出、回读与工作台复查

项目保留模型规格、生成源码和正式 GLB。规格写明单位、正面轴、部件层级、材质、动作和推测。沿用已有资产的路径。第一次制作可放在 Source/、Models/ 和项目根目录的模型规格.md。单独交付 HTML 由用户决定。

使用项目自己的 Three.js GLTFExporter 将候选 GLB 写到同一项目；含隐藏的表情或替换部件时设置 onlyVisible:false 并持久化可见性。检查通过后再原地替换正式文件，失败时保留上一次可用版本。对新文件用本技能通用检查器，例如：

```powershell
node "$S/scripts/verify-model.mjs" Models/Lamp.glb --node Shade
node "$S/scripts/verify-model.mjs" Models/Xinghua.glb --clip Walk --clip Idle --visible Face --hidden Face_Cry --hidden Face_Angry
```

按实际资产替换名字。脚本输出 JSON，失败返回非零。它用 Node 解码内嵌图片，检查纹理槽、UV 和网格；Draco 或 KTX2 需要对应解码器。回读到剪辑名字只证实剪辑存在，运动效果另按角色文档采样。技能拷到工作台以外时可用 WORKBENCH_ROOT 指定带 Three.js 依赖的工作台目录。

需要外观验收时，可用工作台视口或离线渲染图对照参考图。使用工作台时，在资产库双击 GLB，检查正面、侧面、背面和选区层级。逐项移动可编辑部件并恢复，观察兄弟部件。角色逐条单独播放。已有场景用资产库刷新，复查同资源的实例仍在原位置；用户需要跨软件交付时，记录实际测试的目标导入器及版本。
对返回 Three.js Object3D 的无参工厂（.mjs 或支持 TypeScript 类型剥离的 Node 上的 .ts），可直接运行下列命令。先创建 Models 目录，确保源码能解析 three。工具保留隐藏节点和动画，候选文件在目标目录回读成功才替换成品。在资产项目根目录运行，参考贴图路径相对此目录。程序化 Canvas、RGBA8 数据贴图和 TextureLoader 本地图片均可用于标准材质。把规格要求的槽位作为 --map 参数传入，例如 --map map --map normalMap --map roughnessMap。导出后的 shader 自定义效果应另行烘焙和核对。

```powershell
node "$S/scripts/export-model.mjs" Source/model.mjs createModel Models/Lamp.glb --node Shade
```