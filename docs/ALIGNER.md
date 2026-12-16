# 对齐包（逐字歌词与节拍）

网易云多数歌只有逐行歌词（lrc）。插件把一句里的字按音节平均摊开（`spreadWords`），字亮起的时刻常和演唱差半拍以上；在插件里从音频直接找字的起点也试过，比平均摊还差（见 [ANALYSIS.md](ANALYSIS.md)“逐字时间”）。明显变好要靠语音模型做强制对齐，但模型几百 MB，而网易云的 Chrome 91 没有 Worker 和 WebGPU。

所以对齐做成插件之外的可选包：设置中下载（约 490 MB），由独立的本机进程（嵌入式 Python + onnxruntime，有显卡走 DirectML）计算，插件只写任务、读结果。插件随包带有新版对齐脚本，语音模型仍需单独安装。包格式 2 起同一个进程还做节拍（Beat This!，见 [ANALYSIS.md](ANALYSIS.md)“节拍：Beat This!”）。

同一个包还跑鼓点模型（ADTOF，约 2.2 MB，第一次用时另下）。来源、非商业许可、缓存和回退见 [RHYTHM.md](RHYTHM.md)。模型在时插件用 `rhythm.py` 包着 `align.py` 跑。

## 插件侧行为

- 设置“歌词与对齐”：下载（显示进度）/ 已安装 / 删除；装的是旧格式（`installed.json` 的 `version` 小于插件的 `PACK_VERSION`）时显示“需要更新”，更新时 `models\` 里已有的模型（同名，或拼合后的同名文件）不再下载，从格式 1 升到 2 约 130 MB。
- 节拍：每首歌第一次分析前跑一次节拍任务，等它的结果再分析（最多 40 s，超时或出错用插件自己的节拍）；提前分析下一首时在后台用 CPU、2 线程。结果按歌（id 和整秒时长）存在 `cache\rhythm-3-<id>-<时长>.json`（含鼓点），之后直接读。0.10 留下的 `cache\beats-<id>-<时长>.json`（只有节拍）照样读；鼓点模型在时，任务带 `beatsFrom` 只跑鼓点（约 2 s），不重跑 Beat This!。
- 只有逐行歌词的歌第一次播放时，MV 先按估算开播，信息栏显示“歌词对齐中”；几秒到半分钟后换成对齐结果，显示“歌词已对齐”。结果按歌和歌词缓存，下次在分析之前就套上（段落分析也用对齐后的时间）。
- 逐字时间按歌曲保存。“自动”在后台核验 yrc，仅在模型找到连续错行时替换对应句子。没有 yrc 时逐字对齐。“网易云”跳过歌词对齐，不影响节拍任务。“音频对齐”允许重算 yrc，纯音乐不做歌词对齐。
- `src/lyrics/source.ts` 复制原文和逐字时间。自动核验时保留 yrc 句首，手动按音频对齐时优先用邻近且同文的 lrc 句首作为锚点，没有匹配则用原句首。只替换模型实际对上的句子。切换来源会重新准备歌曲，原请求晚到也不会覆盖新选择。重新对齐依赖句首时间，效果可能比原逐字差。例如《Cytus II Opening - The Whole Rest》94 个词，对齐包比 yrc 中位晚 0.52 s，一成晚 1.6 s 以上。

## 流程（逐字时间）

1. 插件（`src/plugin/aligner.ts`）用 `OfflineAudioContext` 把整首歌解码成 16 kHz 单声道 16 位 PCM，连同每句的时间戳、下一句的时间戳和句内的词写成任务文件（整句在括号里的和声句、由打字机式歌词合并出的句子不带词，见 [LYRICS.md](LYRICS.md)），用 `app.exec` 直接启动 `pythonw.exe words-3\align.py <任务>`（不经 `cmd`，路径写法见 [CLIENT.md](CLIENT.md) 的“BetterNCM 的文件接口”），每 0.8 s 查一次结果文件。对齐进程是低优先级。
2. 对齐包（`tools/aligner/fa.py`）：
   - 模型：Meta 的 MMS-FA（`torchaudio.pipelines.MMS_FA`，wav2vec2，3 亿参数，按拉丁字母输出每帧概率），导出 ONNX，矩阵乘法量化为 int8：1.26 GB → 355 MB，精度不变。卷积也量化在 CPU 上反而慢一倍多，没用。
   - 汉字连成整句取拼音，再映射回每个字。假名和韩文按表转写。日语有时间匹配的罗马音时，用假名与读音分界确定汉字读音。匹配失败时混合日语句的汉字留给插值。带变音符号的拉丁字母会归一化，西里尔、希腊及部分阿拉伯字母按近似读音转写。括号内的和声和没有读音的词跳过。
   - 一次声学推理产生整首歌的字母概率。先在原句附近按约 15 秒一组解码。首字允许提前 0.8 秒或延后 1.5 秒，词间保留可跳过伴奏的通配符，遇到清晰人声时提高跳过代价。
   - 再以约 55 秒为一组，带上相邻句作为上下文，在相邻时间标记附近尝试跨句匹配，最大位移 12 秒。只有连续不同句子的匹配同时改善且方向一致，或连续多句在同一方向的相邻标记处得到支持，才输出纠偏后的首字时间 `anchor`。重复副歌使用更严格的门槛。跳过过长空白、时间逆序及孤立候选。
   - 输出每个词的 [起点, 字母结束]，起点整体提前 0.04 s（CTC 认出字母比实际开始晚一两帧）；每句输出字母平均概率作为可信度。
   - 已装格式 2 对齐包时，插件把随包脚本写入单独的 `words-3` 目录，复用包内 Python 和模型。新版缓存名包含 `words-3`、曲目 ID 和歌词、读音与时间的哈希，旧逐字缓存与节拍缓存保留。
3. 插件套用（`src/lyrics/aligned.ts` 的 `applyAlignment`）：可信度低于 `MIN_CONF`（0.005）的句子保留估算（这一档对齐比估算差）；没对上的词按音节插值；词的结束取下一个词的开始，中间停顿超过 0.6 s 时除外；最后一个词至少延续到字母结束 + 0.2 s 或每音节 0.3 s，不越过下一句。
   - 不采信的位置（`believed`）：对齐在窗口里给每个字母都找个位置，一句听不清的后半句会被挤到窗口末尾，也就是这句后面的间奏里。离上一个词结束超过 3 s 才开始的词、或晚于“时间戳 + 2 s + 前面每音节 0.6 s”的词，连同它后面的词都当作没对上，接在最后一个可信的词后按每音节 0.3 s 排。
   - 句子在最后一个词结束时结束，不再和估算的结束取较晚者（估算按每音节约 0.6 s 给，常比实际唱的长）。
   - 网易云缓存里有逐字答案的 6 首（1 051 词）：后面跟着空档的 10 句里，唱完 2 s 后还在屏幕上的从 9 句降到 4 句；词首误差 ≤0.25 s 80.0% → 80.5%。

## 节拍任务

1. 插件把 44.1 kHz 单声道音频（需要时才解码，缓存里有的歌不解码）写成 16 位 PCM（Beat This! 在进程内重采样到 22.05 kHz），任务文件带 `"task": "beats"`，同样用 `app.exec` 启动 `pythonw.exe align.py <任务>`，每 0.3 s 查一次结果。
2. `tools/aligner/beats.py`：照 `beat_this.inference.Audio2Beats`（minimal 后处理）算——对数梅尔（1024 点 STFT、hop 441 即 50 fps、30 Hz–11 kHz 的 128 个 slaney 梅尔带、log1p(1000·x)，滤波器组随模型存成 `beat_mel.npy`），1500 帧一块、两侧各重叠 6 帧（前一块优先），logit 在 ±3 帧内最大且大于 0 处为拍或重拍，相邻帧取均值，重拍移到最近的拍。
3. 输出：`beats`、`downbeats`（s），`beatProb`、`downProb`（每帧概率，3 位小数），`fps`（50），约 100 KB；有鼓点模型时另有 `drums`。整理、合并和恒速网格在插件里做（`src/analysis/beatthis.ts`），包里只有推理。

模型由 `tools/aligner/export_beats.py` 从 Beat This! 的 final0 检查点导出（ONNX opset 17，时间轴可变，83 MB；需要 torch、torchaudio 和 `beat_this`）。与 PyTorch 版对照：每帧概率差 10⁻⁵ 量级，198 首节拍一致度最低 0.9985；DirectML 与 CPU 的结果相同。

## 本次回归

- 本地《病》226.5 秒版本用 Edge 解码、DirectML 推理。30 句中连续 12 句纠偏，截图附近两句的首字从原标记 89.889、93.031 秒调到 87.26、89.10 秒。已核对同步和缓存结果，未逐字人工标注。
- 6 首英文歌的逐行歌词对照网易云逐字标记，共 172 句、931 词。相同声学输出下，词首误差不超过 100 毫秒的比例从 69.50% 提到 71.64%，不超过 250 毫秒从 80.99% 提到 82.49%。中位数均为 40 毫秒。正常输入未触发跨句纠正。
- 压力测试将这些歌曲中相邻句间距小于 9 秒的内部句子分别前后挪一个时间标记。258 个错位样本里，首词误差在 550 毫秒内的从 3 个增至 122 个。仍有部分弱唱和重复段落无法恢复。其他语言的自动化用例验证转写与模拟声学信号下的落点，不代表这些语言的实唱准确率。

## 历史评测

评测集：网易云缓存中同时有逐字和逐行歌词的歌，用逐行版去对齐、逐字版作答案，比较每个词的起点。中文歌《溯》没有网易云逐字歌词，用 AMLL 社区的 TTML 作答案。

| | 平均摊（估算） | 对齐后 |
|---|---|---|
| 58 首（几乎全英文，12 862 词）误差中位数 | 0.265 s | 0.050 s |
| ≤0.1 s | 21.2% | 70.2% |
| ≤0.25 s | 47.8% | 82.2% |
| 句首词 ≤0.25 s | 62.8% | 79.8% |
| 《溯》（181 字）误差中位数 | 0.437 s | 0.079 s |
| 《溯》≤0.25 s | 23.8% | 79.6% |

2 066 句中 1 906 句用上对齐结果，其余可信度太低。

耗时（3–4 分钟的歌，含载入模型）：RTX 5070 Ti 笔记本 DirectML 5–6 s；CPU（i9，32 线程）9.6 s，限 4 线程 15.8 s。

对得差的：声码器人声（Daft Punk《Give Life Back to Music》，中位 0.54 s）、电子乐里重度处理的人声（《Why We Lose》《dashstar*》，0.26–0.27 s）。

## 试过、没用的

- **Qwen3-ForcedAligner-0.6B**（Apache 2.0）：句中准，句首常被拉到窗口开头或吃到上一句末尾的同一个词；4 首上 ≤0.25 s 约 70%，同条件 MMS 85%。模型 1.8 GB，要 PyTorch。
- **先人声分离再对齐**（Kim_Vocal_2，MDX-Net）：结果与直接对原曲几乎相同，却多 66 MB、CPU 上每首多一分钟以上，模型授权不明。
- **不加时间约束、对齐后再检查**：重复歌词（“really really really…”）会整句滑到相邻那一遍，15% 的句子要退回估算；加约束后降到 3%（加可信度门槛后 8%）。
- **每句单独对齐**：窗口混入上一句尾巴，句首更差（≤0.25 s 74.4% 对 78.8%）。组长 8 s 与 15 s、句首上限 1.5 s 与 0.8 s 都没有差别。

## 包的结构与发布

```sh
python tools/aligner/build.py --python <python-3.12.x-embed-amd64.zip> --wheels <目录> --model <mms_fa.onnx> --beats <放 beat_this.onnx 和 beat_mel.npy 的目录>
python tools/aligner/build.py --runtime <上一版的 aligner-runtime.zip> --model … --beats …    # 只换脚本，沿用上一版的 Python 和依赖
```

输出到 `build/aligner/release/`：

- `aligner-runtime.zip`（48.5 MB）：嵌入式 Python 3.12、numpy、onnxruntime-directml、pypinyin，以及 `align.py`、`fa.py`、`beats.py`、`LICENSES.txt`、`version.json`。
- `mms_fa.onnx.001`–`.004`（每个 ≤95 MB，共 355 MB）、`beat_this.onnx.001`（83 MB）：分卷后插件逐个下载写盘，不在内存里放几百 MB；`align.py` 首次用到时拼回。
- `beat_mel.npy`（0.3 MB）：节拍模型输入的梅尔滤波器组。
- 共 7 个文件，487 MB。
- `aligner.json`：版本、文件名、大小、SHA-256。

模型由 `tools/aligner/export_model.py` 从 torchaudio 导出（需要 torch、torchaudio）。轮子：

```sh
pip download --platform win_amd64 --python-version 3.12 --only-binary=:all: --no-deps -d <目录> numpy onnxruntime-directml pypinyin
```

插件从 `https://github.com/xiaoming6680/NCM-BetterMV/releases/download/aligner-v2/` 下载（格式 1 的包在 `aligner-v1`），装在 `<BetterNCM 数据目录>\BetterMV\aligner`（默认 `C:\betterncm\BetterMV\aligner`），结果缓存在其中的 `cache\`，删除时整个文件夹删掉。安装完成的标记是 `installed.json`（`{"version":2}`，读取时去掉 BOM，兼容手写的文件）。

包格式变化时：插件和包里的 `PACK_VERSION` / `VERSION` 一起递增，并发布新标签。

开发预览时，URL 加 `?align` 开启逐字时间，加 `?beats` 使用插件默认的自适应节拍识别。对照时用 `?beats=half` 复现旧版折半网格，`?beats=full` 使用旧版整理后未折半的网格。开发服务器代替插件运行对齐包（`vite.config.ts` 的 `/align/`），Python 和模型取 `dev/aligner/` 里解开的包，脚本用仓库里的。解码、任务和套用走插件的同一套代码。

## 授权

MMS-FA 是 CC BY-NC 4.0：可免费分发，需署名，不可商用。作为免费插件的可选下载没有问题；如果插件收费，必须换模型。Beat This!（代码和权重）是 MIT。其余组件见 `tools/aligner/LICENSES.txt`。

## 已知问题

- 中文只评测了一首。中文字普遍比答案晚约 0.08 s（英文约 0.03 s），原因可能是拼音声母（zh、sh、x）的字母概率起得晚，也可能是答案偏早。
- 日语缺少罗马音时，混合假名句里的汉字依赖插值。完全由汉字组成、又缺读音的句子仍可能被当作中文。
- 括号里的和声、念白不对齐，按前后词插值。
- 声码器和重度处理的人声：可信度低时退回估算，可信度高但错的会错。
- 下载只有 GitHub 一个源。

## 评测

运行 `python tools/aligner/test_words.py` 可检查转写、双向错行和静音回退。`eval.py --pcm-dir dev/eval-pcm --model <模型路径>` 可复用本地 22050 Hz 单声道样本与已缓存歌词。

```sh
python tools/aligner/eval.py --model <mms_fa.onnx> [--cpu] [--ttml <目录>] [歌曲 id …]
dev/aligner/python/python.exe tools/aligner/eval_beats.py [--model <beat_this.onnx>] [--cpu]   # 评测集的节拍，给各评测脚本的 --beats
```

评测网易云缓存里所有同时有逐字和逐行歌词的歌（歌词首次从网易云取，存在 `dev/align-eval/`）；`--ttml` 指定 AMLL 的 TTML 文件作为无逐字歌词的歌的答案。依赖 numpy、onnxruntime（`-directml` 才走显卡）、pypinyin、soundfile。
