# Markdown 简历生成器

将 Markdown 格式的简历绑定到自定义 HTML/CSS 模板，自动生成美观的静态 HTML 文件。

## 功能特性

- 📝 支持标准 Markdown 语法编写简历
- 🎨 可自定义 HTML/CSS 模板
- ⚡ 一键生成静态 HTML 文件
- 🔄 支持多模板切换（需扩展）

## 项目结构

```
static-resume-builder/
├── templates/              # 模板文件
│   ├── default.html        # 默认HTML模板
│   ├── default.css         # 默认CSS模板样式
│   └── images/             # 模板图片资源
├── scripts/                # 脚本文件
│   └── generate.js         # 生成脚本
├── package.json            # 项目配置
└── README.md               # 项目说明
```

## 快速开始

### 前置要求
- Node.js (v14+)
- npm (v6+)

### 安装
```bash
git clone <仓库地址>
cd static-resume-builder
npm install
```

### 使用方法
1. 创建并编辑你的简历内容（Markdown 文件）：
   ```bash
   # 示例：在项目根目录创建 resume.md
   echo "# 我的简历\n\n## 个人信息\n..." > resume.md
   ```

2. 生成HTML简历：
   ```bash
   npm run generate
   ```

3. 查看生成的简历：
   ```bash
   open resume.html  # MacOS
   # 或
   start resume.html # Windows
   ```

## 自定义模板
1. 在 `templates/` 目录下创建或修改HTML/CSS文件
2. 修改 `scripts/generate.js` 中的模板路径（如有需要）
3. 重新运行生成命令

## 高级用法

### 自定义文件路径
```bash
# 指定输入/输出路径
node scripts/generate.js \
  -i ./resume.md \
  -o ./output.html \
  -t ./templates/custom-template.html

# 或使用npm脚本
npm run generate -- -i ./resume.md -o ./output.html
```

## 贡献
欢迎提交 Issue 或 Pull Request！

## 许可证
MIT