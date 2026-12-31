// 打开对话、加载更早消息的英文。
export const threadWords: Record<string, string> = {
  "上移": "Move up",
  "下移": "Move down",
  "只管这段对话": "This chat only",
  "管「{name}」整个项目": "All of “{name}”",
  "这段对话里都允许": "Allow for this conversation",
  "仅此对话 · {title}": "This conversation only · {title}",
  "仅在「{title}」这段对话中，允许 {name} 在项目「{project}」（{path}）内操作，含派出的任务。可在设置的「已授权免确认」中收回。": "Allow {name} to act in {project} ({path}) only for “{title}”, including delegated tasks. Revoke in Settings under Auto-approved permissions.",
  "允许 {name} 在项目「{project}」（{path}）的所有对话中操作。可在设置的「已授权免确认」中收回。": "Allow {name} to act in every conversation in {project} ({path}). Revoke in Settings under Auto-approved permissions.",
  "未收到结果": "No result received",
  "{n} 未收到结果": "No result received for {n}",
  "已在别处处理，你写的内容还在": "Handled elsewhere. Your draft is still here.",
  "放进输入框": "Insert in message",
  "丢弃草稿": "Discard draft",
  "1 条等你确认": "1 pending approval",
  "1 条等你回答": "1 question to answer",
  "暂时读不到对话，请重试": "Can’t read this conversation right now. Try again.",
  "对话还没保存，将自动重试": "Conversation not saved yet. Retrying automatically.",
  "有草稿还没保存到本机，将自动重试": "Some drafts haven’t been saved on this device yet. Retrying automatically.",
  "另一窗口改过这份草稿，当前内容未保存": "This draft changed in another window. Your current edits haven’t been saved.",
  "项目还没保存，请重试": "Couldn’t save the project. Try again.",
  "正在加载更早的消息": "Loading earlier messages",

  "松手放进这段对话": "Drop to attach to this chat",
  "上下文已用 {n}%，快满时会压缩早先的内容": "{n}% of context used. Earlier messages may be condensed when it fills up.",
  "补充消息不会回答上面的问题": "Send a separate message here",
  "排队发送": "Queue message",
  "上一项": "Previous",
  "下一项": "Next",
  "等你回答": "Needs an answer",
  "等你确认": "Needs approval",
  "拒绝原因（可不填）": "Reason for declining (optional)",
  "提交回答": "Send answer",
  "确认拒绝": "Decline",
  "没有返回错误详情": "No error details returned",
  "已允许一次": "Allowed once",
  "已拒绝": "Declined",
  "在做": "Working",
  "其他成员": "Other members",
  "等你处理": "Needs you",
  "出错了": "Error",
  "有新内容": "New messages",
  "这轮已停，点「从此处继续」接着做": "This turn has stopped. Select Resume here to continue.",
  "连接断了，正在重连，恢复后自动发送": "Connection lost. Reconnecting and sending automatically once online.",
};

Object.assign(threadWords, {
  "展开全部 {n} 行": "Show all {n} lines"
});

Object.assign(threadWords, {
  "连接断了，正在重连": "Connection lost. Reconnecting…",
  "{n} 分钟": "{n} min",
  "{n} 小时": "{n} hr"
});

Object.assign(threadWords, {
  "用时 {t}": "Took {t}",
  "{n} 件都交回了": "All {n} tasks returned",
  "看改动": "View changed files",
  "已做的改动会保留，再点停止这项任务": "Changes will remain. Click again to stop this task."
});

Object.assign(threadWords, {
  "上次看到这里": "Last read here",
  "还在输出": "Still writing",
  "{name} 交回了": "{name} returned a result"
});

Object.assign(threadWords, {
  "90 秒没有动静": "No activity for 90 seconds",
  "在想": "Thinking",
  "再等等": "Keep waiting"
});

Object.assign(threadWords, {
  "对话正文": "Conversation",
  "在对话里查找": "Find in conversation"
});

Object.assign(threadWords, {
  "{n} 步": "{n} steps"
});

Object.assign(threadWords, {
  "{i}／{n}": "{i} / {n}",
  "选好了 · {n} 项": "Submit {n} selected"
});

Object.assign(threadWords, {
  "正在保存：本项目始终允许": "Saving: Always allow in this project",
  "正在保存：这段对话里都允许": "Saving: Allow for this conversation",
  "查看完整命令": "Show full command",
  "展开已收到的部分": "Show received portion",
  "后面还有 {n} 字没显示": "{n:character|characters} omitted from the end"
});

Object.assign(threadWords, {
  "项目文件夹": "Project folder"
});

Object.assign(threadWords, {
  "后台未连接，先写草稿，连上后再发": "Offline. Keep writing and send once connected.",
  "额度用完了，发送会重试": "Quota reached. Send to retry.",
  "补充消息不会批准或拒绝操作": "A message here won’t approve or deny the request.",
  "后台未连接，现在发不出": "Offline. Can’t send right now.",
  "先写点什么": "Write a message first",
  "{name} 按分工表派活": "{name} delegates using the team plan"
});

Object.assign(threadWords, {
  "{n} 字 · ⌘ ↵ 发送": "{n} characters · ⌘ ↵ Send",
  "排在第 {n} 个": "Queue position {n}",
  "↵ 发送 · ⇧↵ 换行": "↵ Send · ⇧↵ New line"
});

Object.assign(threadWords, {
  "接下来由 {name} 单独处理": "{name} will work alone from here."
});

Object.assign(threadWords, {
  "不能附加文件夹，请选择里面的文件": "Choose files inside the folder to attach them.",
  "正在发送": "Sending"
});

Object.assign(threadWords, {
  "粘贴的文字 · {n} 字": "Pasted text · {n} characters"
});

Object.assign(threadWords, {
  "按分工表派活": "Delegates using the team plan"
});

// 可视化：对话内的流向、步骤、收尾和正文图。
Object.assign(threadWords, {
  "跑": "Run",
  "搜": "Search",
  "上网": "Web",
  "想": "Think",
  "，{n} 次没过": ", {n} failed",
  "成员用时（并行不重复）{time}": "Member time (without overlap) {time}",
  "本轮文件 · {n} 个文件": "This round · {n:file|files}",
  "趋势图": "Trend",
  "数值对比": "Compare values",
  "图": "Chart",
  "表": "Table",
  "流程图": "Flowchart",
  "时序图": "Sequence diagram",
  "代码": "Code",
  "查看 {n} 件": "Show {n:task|tasks}",
  "查看交回后的回复 · {task}": "Go to reply after {task}",
  "返工": "Rework",
  "{n} 件": "{n:task|tasks}",
  "最久的是 {name} {task}，{time}": "Longest task · {name} · {task} · {time}",
  "查看本轮用时和文件": "Show time and files for this round",
});
