# 净图

一个本地优先的图片修复小工具：前端支持拖拽上传、框选/画笔标注、修复、原图对比与 PNG 下载。图片只在浏览器中处理，不会上传到服务器。

> 请仅处理自己拥有或获得授权编辑的图片。

## 前端

### macOS 快捷启动

在 Finder 中双击 `启动净图.command`。首次启动会自动安装依赖，随后打开浏览器；停止时在终端按 `Control + C`。

如果 macOS 第一次阻止打开，请右键该文件，选择“打开”，再确认一次。

### 终端启动

```bash
npm install
npm run dev
```

打开终端显示的本地地址即可使用。浏览器版采用邻近纹理取样，适合背景较平滑、位置靠边的小标记。

## Python 批处理脚本

```bash
python3 -m pip install -r requirements.txt
python3 scripts/remove_watermark.py input.jpg output.png --rect 1020,760,210,60
```

`--rect` 的格式是 `x,y,宽,高`，可以重复添加多个区域。默认会在框内识别浅色文字后再修复，避免把整块背景抹平；若确实要替换整个框，可加 `--rect-mode solid`。脚本使用 OpenCV 修复，复杂背景通常比纯浏览器版更自然：

```bash
python3 scripts/remove_watermark.py input.jpg output.png \
  --rect 1020,760,210,60 \
  --radius 5 \
  --method telea
```

也可以用黑白蒙版：白色区域会被修复。

```bash
python3 scripts/remove_watermark.py input.jpg output.png --mask mask.png
```
