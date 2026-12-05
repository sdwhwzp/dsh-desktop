# 连接 30 的桌面客户端

此 fork 的 `dev` 分支新增远程桌面客户端，连接现有 30 服务器。原有网页、账号、会话、插件、文件夹管理、SSH 和运行服务继续保留，网页可独立使用；桌面端不是这些功能的替代入口，也不会停止服务器上的业务进程。

## 使用

1. 打开 **Tizhi AI Desktop**，填写管理员提供的服务器地址并点击连接。首次启动两个地址均为空，不自动访问任何业务服务器；目录连接地址可留空，配对时采用服务器配置。填写的设置只保存在本机。
2. 在原有网页登录页面输入账号和密码。普通账号与管理员均可登录，权限由 30 的现有账号系统判断。
3. 点击窗口顶部 **本机目录 → 选择本机目录**，在系统选择器中选择允许当前账号读写的目录。
4. 连接成功后点击 **返回会话**，在 30 的工作区列表选择对应本机工作区；Agent 可以读写文件，并在该电脑执行 Git、安装依赖和构建命令。Windows 使用 PowerShell，macOS 使用 Bash；无需手动添加 `--allow-shell`。
5. 在 **本机目录** 页面查看连接状态、断开、重新连接或移除接入。断开和移除不会删除本机文件。

目录按服务器地址和账号编号隔离。退出账号、登录过期、切换账号或关闭桌面客户端会停止本机目录访问。重新登录原账号后恢复其已启用目录；普通网络中断会自动重连。桌面端不会替其他账号连接目录。

当前服务器主页面的复制按钮可以写入系统剪贴板；网页主动读取剪贴板、嵌入页面和其他站点的剪贴板请求仍被拒绝。选中文字后也可以使用“编辑 → 复制”或系统复制快捷键，粘贴使用系统粘贴快捷键。

Windows 和 Mac 桌面包默认启用本机 Shell，新配对和已有目录重连均向服务器声明此能力。命令以启动桌面端的系统用户身份执行；初始工作目录属于所选目录，命令本身可访问该系统用户有权限访问的其他路径。系统管理员/root 权限及 macOS 受保护目录访问仍由操作系统授权，不通过关闭远程网页沙箱取得。独立的 Office 自动化工具暂未接入。Agent 在 30 个人工作区执行终端命令的现有功能仍然保留；关闭桌面端不会停止 30 上托管的测试服务。

目录服务端口与网页端口分开。若网页可以登录但目录无法连接，请核对 **本机目录** 页面的目录连接地址及端口映射；留空时采用服务器下发的配置。HTTPS 服务器必须搭配 WSS，不自动降级。

### 应用内更新

应用在启动后 15 秒检查更新，运行期间每 6 小时检查一次。发现新版后自动在后台下载，检查或下载失败会在 5 分钟后重试，后续失败时逐步延长间隔，最长 6 小时。也可以点击顶部的 **检查更新** 立即检查。

下载完成后，点击顶部的 **重启并更新** 安装。重启前会停止本机目录操作，重启后使用原有登录状态、服务器设置和目录授权。Windows ZIP 版首次更新会询问是否安装到当前用户的应用目录，之后从安装版继续使用。

尚未内置更新源的版本需先安装一次支持应用内更新的版本。macOS Apple Silicon 使用通过公证的 ZIP 更新包。Windows x64 使用 NSIS 安装程序；配置发布者后安装包必须带匹配的 Authenticode 签名，未配置时仍自动检查并下载更新，但不校验代码签名。应用从发布时内置的 HTTPS 地址 `/gateway/desktop/updates/` 读取更新，该地址独立于会话服务器设置。

## 开发与打包

### 内置 Tailscale / Headscale

远程客户端默认关闭内网连接，直接使用填写的服务器和目录连接地址，不需要内网密钥。内置官方 `tsnet` 作为可选连接方式；启用后使用预置的 `https://gr.gr-iot.cn:18443` 控制服务器和 `gr.gr-iot.cn` 到 `100.64.0.6` 的内网路由。用户电脑无需另装 Tailscale、系统服务、网卡驱动或 Go；Go 只用于构建。需要内网时，在 **本机目录 → 内网连接** 中粘贴管理员提供的预授权密钥并点击 **保存密钥**，再点击 **重启并连接**。完整重启后显示 **内网已连接** 即完成；显示 **等待管理员批准** 时需由管理员批准设备后重启；显示登录入口时，完成内网账号登录即可。

密钥只写入当前用户数据目录的 `desktop/tailscale.json`，不会写回安装包、网页状态或日志。管理员仍可使用 `authKey` 直接写入该文件，或用 `authKeyEnvironment` 指定环境变量。

```json
{
  "enabled": true,
  "hostname": "tizhi-desktop",
  "controlURL": "https://gr.gr-iot.cn:18443",
  "routes": [{ "host": "gr.gr-iot.cn", "address": "100.64.0.6" }],
  "authKey": "<Headscale预认证密钥>"
}
```

覆盖安装保留用户保存的启用或关闭状态。仍保持旧版官方 Tailscale 默认值且没有自定义密钥的配置只迁移控制地址和路由，不自动启用内网；已经自定义控制地址、路由或密钥的配置不会被覆盖。需要关闭已有内网连接时，通过 **内网 → 内网连接 → 打开网络配置** 将 `enabled` 设为 `false`，保存并重启应用。

服务器设置填写 `https://gr.gr-iot.cn:3081/`，目录地址填写 `wss://gr.gr-iot.cn:3082/`；直接连接要求这两个端口从当前网络可达。启用内网后，网页、登录请求与目录 WebSocket 均走同一个进程内网节点；CONNECT 保留原域名、端口、路径、TLS SNI 和证书校验，不能用 IP 替换 HTTPS 域名。30 通过原有账号授权的 WSS 连接读写本机目录、执行终端及已授权的桌面操作。远程客户端不包含本地 Harness，30 上的 DSH 与内网服务仍在服务器运行；其已有内网接入独立于客户端。启动动画由服务器端的 `dsh-boot-animation` 提供。

Windows 同一次构建输出每用户 NSIS 安装程序和解压即用 ZIP，功能、账号隔离、tsnet 与数据位置相同。安装程序提供快捷方式和卸载入口；ZIP 不写安装记录，数据仍保存在 `%APPDATA%/tizhi-ai-desktop`，不随 ZIP 自动迁移。两种包均不请求管理员权限，无签名构建使用手动更新。Mac 在本机打包 DMG 与 ZIP。原有本地 Harness 的打包命令保持原用途。

```sh
npm ci
npm run dev:remote
npm run typecheck
npm test -- test/remote-desktop.test.ts
npm run build:remote
npm run package:remote:dir
```

构建后可运行 `node scripts/remote-clipboard-smoke.mjs --development`，验证默认直连、网页复制、原生编辑菜单和剪贴板读取隔离；脚本使用独立测试配置与本机模拟服务器，并在结束时恢复剪贴板。验证安装包时将 `--development` 替换为实际可执行文件路径。

`npm run dev:remote` 构建后运行远程客户端；原有 `npm run dev`、`npm run build` 和本地 Harness 启动代码保持原用途。两种构建共用 `out/`，切换模式前运行对应构建命令。

原生分发命令：Apple Silicon Mac 使用 `npm run package:remote:mac:arm64`；Windows x64 主机使用 `npm run package:remote:win`。不把 macOS 打出的 Windows 包视为已验证的安装包。构建输出位于 `dist/remote/`。远程包使用独立应用标识 `cn.tzwl.ai.desktop`，不读取原作者桌面端的更新源；无签名的本地包不是正式签名发行版。

## 数据与权限

登录密码直接提交到 30 的登录表单，远程页面不加载桌面 preload，不具备 Node 或目录选择 IPC。原生管理页独立运行，IPC 只接受该窗口的主框架和精确的本地页面地址。远程网页中的普通外链交给默认浏览器。

Electron 的应用数据目录 `tizhi-ai-desktop` 保存服务器设置、按服务器隔离的登录 Cookie 和经系统密钥存储加密的目录授权。密钥存储不可用时拒绝明文保存目录凭据。目录访问凭据不发送到网页或本地管理页面。

每次文件或终端操作重新验证当前账号，并在独立的本机进程执行。文件路径和终端的初始工作目录只接受授权目录内的相对路径，拒绝目录外的符号链接。文件操作最多运行 30 秒；终端默认 120 秒，可由调用设置为最多 600 秒。取消、断开、退出账号和应用退出会请求停止正在运行的命令及其子进程，应用退出等待本机执行进程收尾。该终端是单次命令接口，后台开发服务的持久托管需要单独的服务管理能力；30 上已有的持久服务不受影响。

文件进程复用 dsh-passwords 的源码，保留其实际 LICENSE 中的 GPL 文本及变更记录，参见 [companion source](../vendor/local-workspace/README.md)。远程包包含对应源文件与许可。

旧版客户端保留原服务器设置。切换服务器或从 HTTP 改用 HTTPS 时，在 **本机目录** 页面修改两个地址，重新登录并选择需要接入的本机目录。服务器地址参与目录授权隔离。

已保存的目录在连接前或握手后的账号验证临时失败时会自动重试，每次重试仍验证当前登录账号。服务器确认目录连接后，首个操作会等账号验证通过再执行。恢复连接无需重启应用；退出账号、断开目录或关闭客户端会取消重试。服务器明确拒绝目录凭据时仍需重新授权。

## Windows 构建验证

`dev` 的远程客户端代码变更会触发 `Remote desktop Windows installer` Actions 流程，使用 Windows x64 主机打包 NSIS 安装程序。流程静默安装到独立临时目录，再运行真实 Electron 客户端，验证登录、网页隔离、本机文件读写、Git 分支切换、终端超时及取消、账号切换与重启恢复；测试使用本机模拟服务器，不连接 30 或使用线上账号。

远程安装程序与原作者桌面端共用 `build/installer.nsh`。其中的 `customInstall` 宏只对 `dsh-desktop` 包生效：远程客户端不写入 HKLM 长路径策略、不弹出 UAC 提权添加 Defender 排除、也不删除 `dsh-desktop` 的会话标记；它只有数百个文件，数据目录为 `tizhi-ai-desktop`。

通过后的构件 `tizhi-ai-desktop-windows-x64` 包含安装程序、源码提交、SHA-256 与验证结果，保留 30 天。构建签名版时，在 Actions 配置 `TIZHI_WINDOWS_PUBLISHER_NAME` 仓库变量和 `TIZHI_WINDOWS_CSC_LINK`、`TIZHI_WINDOWS_CSC_PASSWORD` 密钥。发布者名称须与 Authenticode 证书一致。签名版安装测试会核对安装包签名和应用内置的更新发布者。未配置发布者时，安装包不签名，仍写入更新地址。

发布更新时，将验证通过的 NSIS 程序或公证 ZIP 纳入网关安装包清单。对应条目的 `appVersion` 必须与包内 `package.json` 的版本一致，并高于该平台已发布的版本。保留已有发布目录，切换到新目录后检查候选平台的更新元数据和下载地址。

真实 Git 命令测试的等待上限为 20 秒，大于命令自身的 10 秒期限；测试结束时先取消并等待命令退出，再移除临时工作目录。清理钩子同样保留 20 秒，避免 Windows 上仍持有目录的进程与删除操作并行。

## Mac 签名与公证

在 Xcode 的 Apple 账号设置中选择有证书权限的付费团队，通过 **Manage Certificates → Developer ID Application** 创建分发证书。证书与私钥保存在构建机钥匙串中；`security find-identity -v -p codesigning` 必须能找到有效的 Developer ID Application 身份。

在 Apple 账号网页生成此应用的专用密码，然后在终端安全提示中输入一次，保存为公证配置；不要将密码放到命令参数、源码或部署包中：

```sh
xcrun notarytool store-credentials dsh-desktop-notary --apple-id YOUR_APPLE_ID --team-id YOUR_TEAM_ID
```

构建时通过钥匙串配置提交公证，并强制要求有效签名。`CSC_NAME` 使用证书中的名称和团队编号，省略 `Developer ID Application:` 前缀：

```sh
CSC_NAME='Your Name (TEAMID)' APPLE_KEYCHAIN_PROFILE=dsh-desktop-notary \
  npm run package:remote:mac:arm64 -- --config.forceCodeSigning=true --config.dmg.sign=true
```

Electron Builder 会为应用签名、提交公证并附加票据，再生成 DMG 和 ZIP。若单独用 `notarytool` 公证应用 ZIP，应先给 `.app` 附加票据，再生成最终安装包；DMG 另外提交公证并附加票据。所有发布构件必须记录 Apple 返回的 `Accepted` 状态、SHA-256，以及 `codesign --verify --deep --strict`、`spctl --assess` 和 `xcrun stapler validate` 的结果，并运行 `scripts/remote-package-smoke.mjs` 验证实际签名应用。Apple 尚在处理、签名无效或测试失败时不能标记为已公证版本。

公证配置和分发私钥是后续发布所需凭据，不属于测试清理内容。线上安装包与哈希验证通过后，清理本次临时应用、上传 ZIP、构建包和测试日志，保留源码、验证摘要和必要回滚资料。

## 桌面终端能力修复（2026-09-11）

旧安装包在配对、操作白名单和执行进程三处禁用了 Shell，因此会话提示添加 `--allow-shell`，但桌面 UI 没有对应参数入口。升级包含本修复的安装包后，打开桌面端并恢复已接入目录，服务器会更新能力状态；随后回到该本机工作区发送新指令。旧会话记录中的拒绝文本不会被改写。

## 应用图标

桌面程序和安装包使用用户提供的蓝色梯智图标，原始 PNG 保存在 `build/app-icon.png`；Mac ICNS 和 Windows 多尺寸 ICO 由 `node scripts/generate-app-icons.mjs` 在 macOS 上生成并提交，Windows 构建直接使用提交的 ICO。原生管理页使用同一 PNG。替换图标后必须重新打包并为 Mac 重新签名、公证。

## 本机文件提及与侧栏预览

桌面端 0.1.2 配合新版 dsh-passwords 和 dsh-better-sidebar，支持在对应本机工作区通过 `@` 搜索目录内文件，右侧文件面板可展开目录、搜索、预览文本、图片、PDF 与 HTML。读取走本机独立文件进程，不依赖 Shell。更新后彻底退出旧客户端并重新打开，原账号已授权目录会恢复连接。

文件列表默认最多 5000 条，依赖与构建目录默认不参与 @ 索引；管理员可通过服务端配置调整。符号链接不在列表中展示，预览不能访问授权目录外的目标。断线、切换账号和撤销授权都会停止本机文件访问。文件面板目前提供本机读取，修改继续通过 Agent 文件工具执行。
