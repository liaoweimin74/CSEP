import { useCallback, useEffect, useState } from "react";
import {
  App,
  Badge,
  Button,
  Card,
  Empty,
  List,
  Pagination,
  Popconfirm,
  Space,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import {
  AimOutlined,
  CheckOutlined,
  DeleteOutlined,
  FileDoneOutlined,
  InfoCircleOutlined,
  ReloadOutlined,
  RightOutlined,
  SendOutlined,
} from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { notificationApi } from "../../api/notification";
import {
  NOTIFICATION_TYPE_META,
  type NotificationItem,
  type NotificationList,
  type NotificationType,
} from "../../api/notification";

const { Text, Title } = Typography;

const PAGE_SIZE = 10;

/** 通知类型 → 图标（P60 消息列表：类型图标） */
const TYPE_ICONS: Record<NotificationType, React.ReactNode> = {
  SYSTEM: <InfoCircleOutlined />,
  AUDIT: <FileDoneOutlined />,
  MATCH: <AimOutlined />,
  APPLICATION: <SendOutlined />,
};

/** 类型图标底色 */
const TYPE_ICON_COLORS: Record<NotificationType, string> = {
  SYSTEM: "#64748b",
  AUDIT: "#2563eb",
  MATCH: "#059669",
  APPLICATION: "#d97706",
};

/** 筛选 Tab（P60：全部/未读/匹配/审核/投递） */
const FILTER_TABS: Array<{
  key: "ALL" | "UNREAD" | NotificationType;
  label: string;
}> = [
  { key: "ALL", label: "全部" },
  { key: "UNREAD", label: "未读" },
  { key: "MATCH", label: "匹配" },
  { key: "AUDIT", label: "审核" },
  { key: "APPLICATION", label: "投递" },
];

function formatDateTime(value: string): string {
  return value.slice(0, 19).replace("T", " ");
}

/**
 * P60 通知中心（F9-01 站内消息中心，原型 #page-notifications）：
 * - 筛选 Tab：全部/未读/匹配/审核/投递；消息列表：类型图标、标题、内容摘要、时间、已读状态；
 * - 点击未读消息自动标记已读；携带站内跳转链接的消息可跳转对应页面；
 * - 操作：全部已读 / 删除单条（仅接收方本人可见自己的消息）。
 * 通知偏好设置区（F9-04 渠道开关）由后续任务在同一页面接入。
 */
export function NotificationCenterPage() {
  const navigate = useNavigate();
  const { message } = App.useApp();

  const [tab, setTab] = useState<"ALL" | "UNREAD" | NotificationType>("ALL");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<NotificationList>({
    total: 0,
    page: 1,
    pageSize: PAGE_SIZE,
    unreadCount: 0,
    items: [],
  });
  const [loading, setLoading] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, string | number | boolean> = { page, pageSize: PAGE_SIZE };
      if (tab === "UNREAD") params.read = false;
      else if (tab !== "ALL") params.type = tab;
      const { data: res } = await notificationApi.list(params);
      setData(res);
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setLoading(false);
    }
  }, [page, tab]);

  useEffect(() => {
    void load();
  }, [load]);

  /** 点击消息：未读则标记已读；有跳转链接则前往对应页面 */
  const openItem = async (item: NotificationItem) => {
    if (!item.isRead) {
      try {
        await notificationApi.markRead(item.id);
        setData((prev) => ({
          ...prev,
          unreadCount: Math.max(0, prev.unreadCount - 1),
          items: prev.items.map((i) =>
            i.id === item.id
              ? { ...i, isRead: true, readAt: new Date().toISOString() }
              : i,
          ),
        }));
      } catch {
        // 错误提示由 axios 拦截器统一弹出
      }
    }
    if (item.link) navigate(item.link);
  };

  const markAllRead = async () => {
    setMarkingAll(true);
    try {
      const { data: res } = await notificationApi.markAllRead();
      void message.success(res.updated > 0 ? `已标记 ${res.updated} 条通知为已读` : "没有未读通知");
      await load();
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setMarkingAll(false);
    }
  };

  const remove = async (id: string) => {
    setDeletingId(id);
    try {
      await notificationApi.remove(id);
      void message.success("通知已删除");
      await load();
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <Title level={4} style={{ marginBottom: 4 }}>
          通知中心
        </Title>
        <Text type="secondary">
          匹配、审核、投递等关键事件的站内消息；未读消息以圆点标识，点击自动标记已读
        </Text>
      </div>

      <Card>
        <Space style={{ marginBottom: 16, width: "100%", justifyContent: "space-between" }} wrap>
          <Space size={12} wrap>
            {FILTER_TABS.map(({ key, label }) => {
              const showBadge = key === "UNREAD" && data.unreadCount > 0;
              return (
                <Button
                  key={key}
                  size="small"
                  type={tab === key ? "primary" : "default"}
                  onClick={() => {
                    setTab(key);
                    setPage(1);
                  }}
                >
                  {showBadge ? <Badge count={data.unreadCount} size="small" offset={[6, 0]}>{label}</Badge> : label}
                </Button>
              );
            })}
          </Space>
          <Space>
            <Button icon={<CheckOutlined />} loading={markingAll} onClick={() => void markAllRead()}>
              全部已读
            </Button>
            <Button icon={<ReloadOutlined />} onClick={() => void load()}>
              刷新
            </Button>
          </Space>
        </Space>

        <List
          loading={loading}
          dataSource={data.items}
          locale={{ emptyText: <Empty description="暂无消息" /> }}
          renderItem={(item) => (
            <List.Item
              style={{
                cursor: "pointer",
                borderRadius: 8,
                paddingInline: 12,
                ...(item.isRead
                  ? {}
                  : { background: "rgba(3, 105, 161, 0.04)", fontWeight: 600 }),
              }}
              onClick={() => void openItem(item)}
              actions={[
                <Popconfirm
                  key="delete"
                  title="确定删除这条通知？"
                  okText="删除"
                  cancelText="取消"
                  onConfirm={(e) => {
                    e?.stopPropagation();
                    void remove(item.id);
                  }}
                  onCancel={(e) => e?.stopPropagation()}
                >
                  <Button
                    size="small"
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    loading={deletingId === item.id}
                    onClick={(e) => e.stopPropagation()}
                  />
                </Popconfirm>,
              ]}
            >
              <List.Item.Meta
                avatar={
                  <Badge dot={!item.isRead} offset={[-4, 4]}>
                    <div
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: 8,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        color: TYPE_ICON_COLORS[item.type],
                        background: "rgba(3, 105, 161, 0.08)",
                        fontSize: 16,
                      }}
                    >
                      {TYPE_ICONS[item.type]}
                    </div>
                  </Badge>
                }
                title={
                  <Space size={8} wrap>
                    <Tag
                      color={NOTIFICATION_TYPE_META[item.type].color}
                      style={{ marginInlineEnd: 0 }}
                    >
                      {NOTIFICATION_TYPE_META[item.type].label}
                    </Tag>
                    <span style={item.isRead ? { fontWeight: 400 } : { fontWeight: 600 }}>
                      {item.title}
                    </span>
                    {!item.isRead && (
                      <Tag color="red" style={{ marginInlineEnd: 0 }}>
                        未读
                      </Tag>
                    )}
                  </Space>
                }
                description={
                  <div>
                    <Text type={item.isRead ? "secondary" : undefined} style={{ fontSize: 13 }}>
                      {item.content.length > 120 ? `${item.content.slice(0, 120)}…` : item.content}
                    </Text>
                    <div style={{ marginTop: 4 }}>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {formatDateTime(item.createdAt)}
                      </Text>
                      {item.link && (
                        <Tooltip title="查看详情">
                          <Button
                            type="link"
                            size="small"
                            style={{ paddingInline: 4 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              void openItem(item);
                            }}
                          >
                            查看详情 <RightOutlined style={{ fontSize: 10 }} />
                          </Button>
                        </Tooltip>
                      )}
                    </div>
                  </div>
                }
              />
            </List.Item>
          )}
        />
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
          <Pagination
            current={data.page}
            pageSize={data.pageSize}
            total={data.total}
            showSizeChanger={false}
            showTotal={(t) => `共 ${t} 条`}
            onChange={(p) => setPage(p)}
          />
        </div>
      </Card>
    </div>
  );
}
