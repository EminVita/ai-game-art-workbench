# 角色与动作

骨架、蒙皮和动作测量按[插件手册](../runtime/plugins/character/guide.md)及[动画约定](../runtime/plugins/character/reference/animation-contract.md)执行。插件脚本通过 python "$S/scripts/tool.py" character rig_glb_reference.py --help 等命令调用。由 GLB 中 skin.joints 的顺序解释权重；用绑定姿态、动作采样和实际变形判断结果。检查刚性附件是否跟随正确的骨骼，并分别记录插件门槛和工作台播放结果。

用户希望表情独立显隐时，按表情对眼、眉、嘴和专属附件分组，挂在同一头部下。默认只显示一组，动作只控制身体和应随身体运动的部分。导出隐藏节点并写入 KHR_node_visibility。读取后检查切换表情时动作时间连续、换动作后表情保持、保存后仍只有目标组可见。

用 AnimationMixer 驱动磁盘回读的模型，采样完整循环。结合资产检查步幅、支撑脚、呼吸幅度、蒙皮顶点及循环接缝。杏花案例用两条动作配三组表情，单独核对了六种组合。新角色按自己的动作与表情清单验收。
多套 skin 的 GLB 应先检查各自的 joint 顺序，用 --skin <索引> 分别读回。例如 rig_glb_reference.py Models/Xinghua.glb --workspace . --skin 0 --out .img2threejs/rig-0.json。
