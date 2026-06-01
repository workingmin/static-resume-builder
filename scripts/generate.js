#!/usr/bin/env node
/**
 * Markdown 简历生成器
 *
 * 从结构化 Markdown（input/resume.md）中解析出模板变量、动态计算年龄/工龄，
 * 绑定到 Pandoc 风格模板（templates/default.html），生成静态 HTML 简历。
 * resume.md 保持纯内容，无需手写 YAML frontmatter。
 *
 * 用法：
 *   node scripts/generate.js [-i input.md] [-o output.html] [-t template.html]
 */
import fs from 'node:fs';
import path from 'node:path';
import { marked } from 'marked';

// ---------- CLI ----------
function parseArgs(argv) {
  const out = {
    i: 'input/resume.md',
    o: 'output/resume.html',
    t: 'templates/default.html',
  };
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k];
    if (a === '-i' || a === '--input') out.i = argv[++k];
    else if (a === '-o' || a === '--output') out.o = argv[++k];
    else if (a === '-t' || a === '--template') out.t = argv[++k];
  }
  return out;
}

// ---------- Markdown 结构解析 ----------

// 按 `## ` 二级标题切分，返回 { 标题: [该节的行] }
function splitSections(md) {
  const sections = {};
  let current = null;
  for (const line of md.split(/\r?\n/)) {
    const h2 = line.match(/^##\s+(.+?)\s*$/);
    if (h2) {
      current = h2[1].trim();
      sections[current] = [];
      continue;
    }
    if (current) sections[current].push(line);
  }
  return sections;
}

// 解析「- 标签 / 缩进- 值」结构，返回 { 标签: [值, ...] }
function parseFields(lines) {
  const fields = {};
  let label = null;
  for (const raw of lines) {
    const top = raw.match(/^-\s+(.+?)\s*$/); // 顶层列表项 = 标签
    if (top) {
      label = top[1].trim();
      fields[label] = fields[label] || [];
      continue;
    }
    const indented = raw.match(/^\s+(?:-|\d+\.)\s+(.+?)\s*$/); // 缩进项 = 值
    if (indented && label) fields[label].push(indented[1].trim());
  }
  return fields;
}

const firstField = (fields, name) => (fields[name] && fields[name][0]) || '';

// 收集节内所有 `### ` 三级标题
function collectSubheadings(lines) {
  return lines
    .map((l) => l.match(/^###\s+(.+?)\s*$/))
    .filter(Boolean)
    .map((m) => m[1].trim());
}

// ---------- 日期计算 ----------
function parseYearMonth(s) {
  const m = String(s).match(/(\d{4})\D+(\d{1,2})/);
  return m ? { y: +m[1], mo: +m[2] } : null;
}

// 自某年月起的满整年数（当前月份未到则减 1）
function fullYearsSince(ym, now) {
  if (!ym) return '';
  let years = now.getFullYear() - ym.y;
  if (now.getMonth() + 1 < ym.mo) years -= 1;
  return years;
}

// ---------- 正文构建：按源顺序逐段渲染，剔除重复段，特殊段自定义渲染 ----------

// 按 `### ` 把一节切成多个条目 [{heading, bodyLines}]
function splitByH3(lines) {
  const entries = [];
  let cur = null;
  for (const line of lines) {
    const h3 = line.match(/^###\s+(.+?)\s*$/);
    if (h3) {
      cur = { heading: h3[1].trim(), bodyLines: [] };
      entries.push(cur);
      continue;
    }
    if (cur) cur.bodyLines.push(line);
  }
  return entries;
}

// 通用条目渲染（工作经历 / 项目经历共用）：
// 标题「A  B  （时间）」拆解为 名称列 + 机构列（制表位左对齐成列）+ 在职时间（右对齐）；
// 正文仅保留指定的描述字段（工作描述 / 项目描述）。
function renderEntries(sectionTitle, lines, { descField, headVariant, mapHead }) {
  const items = splitByH3(lines).map((e) => {
    const m = e.heading.match(/^(.+?)\s+(.+?)\s+[（(](.+?)[）)]\s*$/);
    const first = m ? m[1].trim() : e.heading;
    const second = m ? m[2].trim() : '';
    const time = m ? m[3].trim().replace(/\s*[-–—~]\s*/, ' - ') : '';
    const [name, org] = mapHead(first, second);
    const desc = parseFields(e.bodyLines)[descField] || [];
    const descHtml = desc.length
      ? `<ol class="entry-desc">${desc.map((d) => `<li>${escapeHtml(d)}</li>`).join('')}</ol>`
      : '';
    return `<div class="entry-item">
  <div class="entry-head ${headVariant}">
    <span class="entry-name">${escapeHtml(name)}</span>
    <span class="entry-org">${escapeHtml(org)}</span>
    <span class="entry-time">${escapeHtml(time)}</span>
  </div>
${descHtml}</div>`;
  });
  return `<h2>${escapeHtml(sectionTitle)}</h2>\n${items.join('\n')}`;
}

// 工作经历：标题为「公司 职位 （时间）」，显示顺序 职位 → 公司，正文取「工作描述」
const renderWorkSection = (lines) =>
  renderEntries('工作经历', lines, {
    descField: '工作描述',
    headVariant: 'entry-head--work',
    mapHead: (company, position) => [position, company],
  });

// 项目经历：标题为「项目名 公司 （时间）」，显示顺序 项目名 → 公司，正文取「项目描述」
const renderProjectSection = (lines) =>
  renderEntries('项目经历', lines, {
    descField: '项目描述',
    headVariant: 'entry-head--project',
    mapHead: (name, company) => [name, company],
  });

// 教育经历自定义渲染：一行（学校 + 学历 + ·学制类型 | 时间右对齐），下方依次为 专业、专业描述。
function renderEducationSection(lines) {
  const items = splitByH3(lines).map((e) => {
    const m = e.heading.match(/^(.+?)\s*[（(](.+?)[）)]\s*$/);
    const school = m ? m[1].trim() : e.heading;
    const time = m ? m[2].trim().replace(/\s*[-–—~]\s*/, ' - ') : '';
    const f = parseFields(e.bodyLines);
    const degree = (f['学历'] || [])[0] || '';
    const eduType = (f['学制类型'] || [])[0] || '';
    const major = (f['专业'] || [])[0] || '';
    const desc = (f['专业描述'] || [])[0] || '';
    const tags = [];
    if (degree) tags.push(`<span class="edu-tag">${escapeHtml(degree)}</span>`);
    if (eduType) tags.push(`<span class="edu-tag">·${escapeHtml(eduType)}</span>`);
    return `<div class="edu-item">
  <div class="edu-head">
    <div class="edu-head-left">
      <span class="edu-school">${escapeHtml(school)}</span>
      ${tags.join('\n      ')}
    </div>
    <div class="edu-time">${escapeHtml(time)}</div>
  </div>
  ${major ? `<p class="edu-major">${escapeHtml(major)}</p>` : ''}
  ${desc ? `<p class="edu-desc">${escapeHtml(desc)}</p>` : ''}
</div>`;
  });
  return `<h2>教育经历</h2>\n${items.join('\n')}`;
}

// 语言能力自定义渲染：每个语言渲染为「语言-熟练程度」标签（有证书则括号附后）。
function renderLanguageSection(lines) {
  const items = splitByH3(lines).map((e) => {
    const lang = e.heading.trim();
    const f = parseFields(e.bodyLines);
    const level = (f['熟练程度'] || [])[0] || '';
    const cert = (f['证书'] || [])[0] || '';
    let text = level ? `${lang}-${level}` : lang;
    if (cert) text += `（${cert}）`;
    return `<div class="language-ability-item">${escapeHtml(text)}</div>`;
  });
  return `<h2>语言能力</h2>\n<div class="language-ability-list">\n${items.join('\n')}\n</div>`;
}

// 逐段渲染正文：drop 的整段跳过；renderers 命中的段自定义渲染；其余走 marked。
function buildBody(sections, drop, renderers) {
  const html = [];
  for (const [name, lines] of Object.entries(sections)) {
    if (drop.includes(name)) continue;
    if (renderers[name]) {
      html.push(renderers[name](lines));
      continue;
    }
    html.push(marked.parse(`## ${name}\n${lines.join('\n')}`));
  }
  return html.join('\n');
}

// ---------- 极简 Pandoc 风格模板渲染 ----------
function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderTemplate(tpl, data) {
  // 1) $for(key)$ ... $endfor$
  tpl = tpl.replace(/\$for\((\w+)\)\$([\s\S]*?)\$endfor\$/g, (_m, key, inner) => {
    const arr = Array.isArray(data[key]) ? data[key] : [];
    return arr
      .map((item) => inner.replace(new RegExp('\\$' + key + '\\$', 'g'), escapeHtml(item)))
      .join('');
  });
  // 2) $if(key)$ ... [$else$ ...] $endif$
  tpl = tpl.replace(
    /\$if\((\w+)\)\$([\s\S]*?)(?:\$else\$([\s\S]*?))?\$endif\$/g,
    (_m, key, ifBlock, elseBlock = '') => {
      const v = data[key];
      const truthy = Array.isArray(v) ? v.length > 0 : !!v;
      return truthy ? ifBlock : elseBlock;
    }
  );
  // 3) $body$（原始 HTML，不转义）
  tpl = tpl.replace(/\$body\$/g, data.body || '');
  // 4) 其余标量 $key$
  tpl = tpl.replace(/\$(\w+)\$/g, (_m, key) => {
    const v = data[key];
    return v == null || Array.isArray(v) ? '' : escapeHtml(String(v));
  });
  return tpl;
}

// ---------- 主流程 ----------
function main() {
  const args = parseArgs(process.argv.slice(2));
  const inputPath = path.resolve(args.i);
  const outputPath = path.resolve(args.o);
  const templatePath = path.resolve(args.t);

  const md = fs.readFileSync(inputPath, 'utf8');
  const template = fs.readFileSync(templatePath, 'utf8');
  const sections = splitSections(md);

  const basic = parseFields(sections['基本信息'] || []);
  const intent = parseFields(sections['求职意向'] || []);
  const works = parseFields(sections['个人作品'] || []);
  const edu = parseFields(sections['教育经历'] || []);
  const now = new Date();

  const workYears = fullYearsSince(parseYearMonth(firstField(basic, '参加工作时间')), now);

  // 意向职位 = 期望职位（期望月薪），并把月薪中的 × 归一化为 ·
  const positionTitle = firstField(intent, '期望职位');
  const salary = firstField(intent, '期望月薪').replace(/\s*[×✕xX]\s*/g, ' · ').trim();
  const positionDisplay = salary ? `${positionTitle}（${salary}）` : positionTitle;

  const data = {
    // 头部
    name: firstField(basic, '姓名'),
    phone: firstField(basic, '手机'),
    email: firstField(basic, '邮箱'),
    position: positionDisplay,
    target_city: firstField(intent, '期望工作城市'),
    // 侧栏 - 基本信息
    age: fullYearsSince(parseYearMonth(firstField(basic, '出生年月')), now),
    education: firstField(edu, '学历'),
    residence: firstField(basic, '居住地'),
    work_years: workYears === '' ? '' : workYears + '年',
    status: firstField(basic, '当前求职状态'),
    // 侧栏 - 技能/证书/作品
    tech_skills: collectSubheadings(sections['专业技能'] || []),
    certificates: collectSubheadings(sections['资格证书'] || []).join('，'),
    github_url: firstField(works, '作品链接'),
    github_desc: (works['作品描述'] || []).join('；'),
    avatar: '', // 暂无头像，模板走占位框分支；后续可扩展
    // 正文（剔除已被侧栏/头部消费的整段；工作经历自定义布局）
    body: buildBody(
      sections,
      ['基本信息', '求职意向', '专业技能', '资格证书', '个人作品'],
      {
        工作经历: renderWorkSection,
        项目经历: renderProjectSection,
        教育经历: renderEducationSection,
        语言能力: renderLanguageSection,
      }
    ),
  };

  const html = renderTemplate(template, data);

  // 输出 HTML
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, html, 'utf8');

  const outDir = path.dirname(outputPath);
  const tplDir = path.dirname(templatePath);

  // 复制 CSS（模板内 <link href="resume.css"> 指向它）
  const cssSrc = path.join(tplDir, 'default.css');
  if (fs.existsSync(cssSrc)) {
    fs.copyFileSync(cssSrc, path.join(outDir, 'resume.css'));
  }

  // 复制素材图片：templates/images/ → output/images/（头像等资源）
  const imagesSrc = path.join(tplDir, 'images');
  const imagesDest = path.join(outDir, 'images');
  if (fs.existsSync(imagesSrc)) {
    fs.cpSync(imagesSrc, imagesDest, { recursive: true });
    console.log(`✅ 已生成简历：${outputPath}`);
    console.log(`   样式文件：${path.join(outDir, 'resume.css')}`);
    console.log(`   图片素材：${imagesDest}`);
  } else {
    console.log(`✅ 已生成简历：${outputPath}`);
    console.log(`   样式文件：${path.join(outDir, 'resume.css')}`);
    console.log(`   ⚠️ 未找到 ${imagesSrc}，跳过图片复制（头像等图片将无法显示）。`);
  }
}

main();
