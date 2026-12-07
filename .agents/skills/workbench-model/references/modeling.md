# 从参考图到模型

在 PowerShell 中设置 $S 为本技能目录的绝对路径，再进入目标资产项目。新任务保存参考图到项目内；复用项目时保留已有状态与检查历史。

```powershell
python "$S/scripts/tool.py" forge state.py init --reference .img2threejs/reference.png --state .img2threejs/state.json --profile generic --spec Source/sculpt-spec.json
python "$S/scripts/tool.py" forge next.py --state .img2threejs/state.json Source/sculpt-spec.json
```

静态角色可选 character，有骨架和动作的角色选 animated-character。已有状态直接运行 next。将清单中的 forge 路径换成启动器调用，例如 python "$S/scripts/tool.py" forge stage1_intake/check_reference_admission.py --help；手册中的 grimoire 路径以 runtime 为根。按当前步骤的输入、产物和门槛推进。

参照 [图像分析](../runtime/grimoire/intake/image_analysis.md) 和 [角色造型](../runtime/grimoire/character/reconstruction.md) 量取轮廓、关节、眼线和主要比例。用命名 Group 表达要独立移动的部件，网格、局部坐标原点和父子关系都影响后续编辑。先用粗模比较同视角轮廓，再做发束、衣褶、材质与装饰。对改款造成的轮廓差异单独说明；将实际测量结果保留在项目内。

角色圆拳、发髻、后脑厚度是杏花的具体设计。修改其他资产时沿用其自身约定。操作到相应阶段时参考 [形状构造](../runtime/grimoire/build/geometry_patterns.md) 和 [偏差修正](../runtime/grimoire/review/self_correction.md)。

完整阶段顺序和每阶段必读手册见 [随包建模流程](../runtime/workflow.md)。文内上游安装与更新步骤仅为来源背景；当前使用包内工具位置。带浏览器的项目可用 runtime/scripts/capture_threejs_playwright.py 按其 manifest 截图（需 Playwright 与浏览器），也可用工作台回读模型后从相同机位取图。
