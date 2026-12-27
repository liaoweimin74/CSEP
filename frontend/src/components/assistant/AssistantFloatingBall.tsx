import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  App,
  Button,
  Drawer,
  Dropdown,
  Empty,
  Input,
  Space,
  Spin,
  Tag,
  Typography,
} from "antd";
import {
  HistoryOutlined,
  PlusOutlined,
  RobotOutlined,
  SendOutlined,
} from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { useAuthStore } from "../../stores/auth";
import {
  AI_DISCLAIMER,
  type AssistantConversation,
  type AssistantConversationDetail,
  type AssistantMessage,
  type AssistantQuota,
  type AssistantSendResult,
  createConversation,
  deleteConversation,
  fetchConversationDetail,
  fetchConversations,
  fetchQuota,
  formatQuotaText,
  resultAlert,
  sendMessage,
  sourceLabel,
  sourceTarget,
} from "../../api/assistant";

const { Text } = Typography;

/** 场景化快捷提问（P19：岗位/课程/指导页内嵌入口的等效兜底） */
const QUICK_QUESTIONS = ["推荐适合我的课程", "分析岗位与我的匹配度", "如何优化我的简历"];

/**
 * F14 学生 AI 就业助手（P19 全局悬浮球，仅学生登录后可见）：
 * 悬浮球 → 侧滑对话栏：新会话 / 历史会话（回看/继续/删除）/ 消息流（含引用来源标签
 * 与固定免责声明）/ 输入区（显示今日剩余次数）；敏感拦截与超限提示由后端返回。
 */
export function AssistantFloatingBall() {
  const { modal } = App.useApp();
  const navigate = useNavigate();
  const role = useAuthStore((s) => s.user?.role);

  const [open, setOpen] = useState(false);
  const [conversations, setConversations] = useState<AssistantConversation[]>([]);
  const [detail, setDetail] = useState<AssistantConversationDetail | null>(null);
  const [quota, setQuota] = useState<AssistantQuota | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [input, setInput] = useState("");
  const [lastResult, setLastResult] = useState<AssistantSendResult | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const loadConversations = useCallback(async () => {
    const list = await fetchConversations();
    setConversations(list);
    return list;
  }, []);

  const loadDetail = useCallback(async (conversationId: string) => {
    const [conversation, quotaValue] = await Promise.all([
      fetchConversationDetail(conversationId),
      fetchQuota(),
    ]);
    setDetail(conversation);
    setQuota(quotaValue);
    setLastResult(null);
  }, []);

  const openPanel = useCallback(async () => {
    setOpen(true);
    setLoading(true);
    try {
      const list = await loadConversations();
      setQuota(await fetchQuota());
      if (list.length > 0) {
        await loadDetail(list[0].id);
      } else {
        setDetail(null);
      }
    } catch {
      // 拦截器提示
    } finally {
      setLoading(false);
    }
  }, [loadConversations, loadDetail]);

  const selectConversation = useCallback(
    async (conversationId: string) => {
      setLoading(true);
      try {
        await loadDetail(conversationId);
      } catch {
        // 拦截器提示
      } finally {
        setLoading(false);
      }
    },
    [loadDetail],
  );

  const startNewConversation = useCallback(async () => {
    try {
      const created = await createConversation();
      setConversations((prev) => [created, ...prev]);
      setDetail({ ...created, messages: [] });
      setLastResult(null);
    } catch {
      // 拦截器提示
    }
  }, []);

  const removeConversation = useCallback(
    (conversation: AssistantConversation) => {
      modal.confirm({
        title: "删除会话",
        content: `「${conversation.title}」将彻底删除且不可恢复，确认删除？`,
        okText: "删除",
        okButtonProps: { danger: true },
        onOk: async () => {
          try {
            await deleteConversation(conversation.id);
            const list = await loadConversations();
            if (detail?.id === conversation.id) {
              if (list.length > 0) {
                await loadDetail(list[0].id);
              } else {
                setDetail(null);
              }
            }
          } catch {
            // 拦截器提示
          }
        },
      });
    },
    [modal, loadConversations, loadDetail, detail?.id],
  );

  const ask = useCallback(
    async (question: string) => {
      const trimmed = question.trim();
      if (!trimmed || sending) return;
      let conversationId = detail?.id;
      try {
        if (!conversationId) {
          const created = await createConversation();
          setConversations((prev) => [created, ...prev]);
          conversationId = created.id;
          setDetail({ ...created, messages: [] });
        }
        setSending(true);
        setLastResult(null);
        const response = await sendMessage(conversationId, trimmed);
        const messages: AssistantMessage[] = [response.userMessage];
        if (response.reply) messages.push(response.reply);
        setDetail((prev) =>
          prev && prev.id === response.conversationId
            ? { ...prev, title: response.conversationTitle, messages: [...prev.messages, ...messages] }
            : prev,
        );
        setQuota(response.quota);
        setLastResult(response.result);
        setInput("");
      } catch {
        // 拦截器提示
      } finally {
        setSending(false);
      }
    },
    [detail?.id, sending],
  );

  // 消息流滚动到底部
  useEffect(() => {
    if (open && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [open, detail?.messages.length, sending]);

  if (role !== "STUDENT") {
    // F14 权限：仅学生登录后可见悬浮球
    return null;
  }

  const alert = lastResult ? resultAlert(lastResult) : null;
  const limitReached = !!quota && quota.remaining <= 0;

  const historyItems = conversations.map((conversation) => ({
    key: conversation.id,
    label: (
      <span style={{ maxWidth: 200, display: "inline-block", overflow: "hidden", textOverflow: "ellipsis" }}>
        {conversation.title}
      </span>
    ),
    children: [
      {
        key: `delete-${conversation.id}`,
        label: "删除会话",
        danger: true,
      },
    ],
  }));

  const onMenuClick = (info: { key: string }) => {
    if (info.key.startsWith("delete-")) {
      const conversation = conversations.find((c) => c.id === info.key.slice("delete-".length));
      if (conversation) removeConversation(conversation);
      return;
    }
    void selectConversation(info.key);
  };

  return (
    <>
      <Button
        type="primary"
        shape="circle"
        size="large"
        icon={<RobotOutlined />}
        onClick={() => void openPanel()}
        style={{
          position: "fixed",
          right: 28,
          bottom: 28,
          width: 56,
          height: 56,
          boxShadow: "0 8px 24px rgba(3, 105, 161, 0.35)",
          zIndex: 1000,
        }}
        aria-label="AI 就业助手"
      />
      <Drawer
        title={
          <Space>
            <RobotOutlined style={{ color: "#0369a1" }} />
            <span>AI 就业助手</span>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {formatQuotaText(quota)}
            </Text>
          </Space>
        }
        placement="right"
        width={440}
        open={open}
        onClose={() => setOpen(false)}
        extra={
          <Space>
            <Button size="small" icon={<PlusOutlined />} onClick={() => void startNewConversation()}>
              新会话
            </Button>
            <Dropdown
              menu={{ items: historyItems, onClick: onMenuClick }}
              trigger={["click"]}
              disabled={conversations.length === 0}
            >
              <Button size="small" icon={<HistoryOutlined />}>
                历史会话
              </Button>
            </Dropdown>
          </Space>
        }
        styles={{ body: { display: "flex", flexDirection: "column", padding: 16, gap: 12 } }}
      >
        {loading ? (
          <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Spin />
          </div>
        ) : !detail ? (
          <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Empty description="暂无会话，点击「新会话」开始提问" />
          </div>
        ) : (
          <>
            <div
              ref={listRef}
              style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 12, paddingRight: 4 }}
            >
              {detail.messages.length === 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <Text type="secondary">你好，我是 AI 就业助手。可以咨询岗位匹配、简历优化、课程推荐等问题。</Text>
                  <Space wrap>
                    {QUICK_QUESTIONS.map((question) => (
                      <Tag
                        key={question}
                        style={{ cursor: "pointer" }}
                        color="blue"
                        onClick={() => void ask(question)}
                      >
                        {question}
                      </Tag>
                    ))}
                  </Space>
                </div>
              )}
              {detail.messages.map((message) => (
                <MessageBubble key={message.id || message.createdAt} message={message} onSourceClick={(target) => {
                  setOpen(false);
                  navigate(target);
                }} />
              ))}
              {sending && <Spin size="small" />}
            </div>
            {alert && <Alert type={alert.type} showIcon message={alert.text} />}
            <div>
              <Input.TextArea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onPressEnter={(event) => {
                  if (!event.shiftKey) {
                    event.preventDefault();
                    void ask(input);
                  }
                }}
                placeholder={limitReached ? "今日提问次数已达上限，请明日再来" : "输入你的问题，Enter 发送，Shift+Enter 换行"}
                autoSize={{ minRows: 2, maxRows: 4 }}
                maxLength={500}
                disabled={limitReached || sending}
              />
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {AI_DISCLAIMER}
                </Text>
                <Button
                  type="primary"
                  icon={<SendOutlined />}
                  loading={sending}
                  disabled={limitReached || !input.trim()}
                  onClick={() => void ask(input)}
                >
                  发送
                </Button>
              </div>
            </div>
          </>
        )}
      </Drawer>
    </>
  );
}

/** 单条消息气泡：用户右侧主色，AI 左侧白底；AI 回复附引用来源标签（可点击跳转） */
function MessageBubble({
  message,
  onSourceClick,
}: {
  message: AssistantMessage;
  onSourceClick: (target: string) => void;
}) {
  const isUser = message.role === "USER";
  return (
    <div style={{ display: "flex", justifyContent: isUser ? "flex-end" : "flex-start" }}>
      <div
        style={{
          maxWidth: "85%",
          padding: "8px 12px",
          borderRadius: 10,
          background: isUser ? "#0369a1" : "#fff",
          color: isUser ? "#fff" : "#334155",
          border: isUser ? "none" : "1px solid #e2e8f0",
          whiteSpace: "pre-wrap",
          fontSize: 13,
        }}
      >
        <div>{message.content}</div>
        {!isUser && message.sources.length > 0 && (
          <div style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: 4 }}>
            {message.sources.map((source) => {
              const target = sourceTarget(source);
              return target ? (
                <Tag
                  key={`${source.type}-${source.id}`}
                  color="blue"
                  style={{ cursor: "pointer" }}
                  onClick={() => onSourceClick(target)}
                >
                  [{sourceLabel(source.type)}] {source.title}
                </Tag>
              ) : (
                <Tag key={`${source.type}-${source.id}`}>[{sourceLabel(source.type)}] {source.title}</Tag>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
