## ADDED Requirements
### Requirement: 浏览项目文件并布景
工作台 SHALL 在 Threepipe 框架内提供以当前项目目录为根的文件面板，允许从子目录拖入 GLB 和双击预览。
#### Scenario: 重复放置
- **WHEN** 用户将同一项目 GLB 从文件夹拖到视口地面两个位置
- **THEN** 每次松手均创建独立实例，选择整件模型；保存后重新打开可恢复两个实例及其位置
#### Scenario: 普通文件和已有项目
- **WHEN** 用户浏览普通文件或旧版资产目录
- **THEN** 普通文件仅列出，已有 GLB 可以预览和拖入，场景原有实例保留

### Requirement: 按原路径刷新模型
场景 SHALL 从项目内原路径更新模型，保留各实例的层级、标识、名称与局部变换。
#### Scenario: 修改原模型
- **WHEN** 原 GLB 修改后用户刷新或重新打开项目
- **THEN** 全部引用它的实例使用最新有效模型，失败时显示原因并保留先前可用内容

### Requirement: 独立项目场景存档
客户端 SHALL 将场景写入项目根目录的 scene.wbscene，并阻止把工作台场景存档拖入视口。
#### Scenario: 从旧项目保存并重开
- **WHEN** 项目仅有旧版 scene.glb
- **THEN** 可以恢复旧场景，下次保存写入 scene.wbscene，后续优先读取该存档
#### Scenario: 拖放
- **WHEN** 从项目面板或资源管理器拖入工作台场景文件
- **THEN** 不生成实例；普通 GLB 模型仍可放置
