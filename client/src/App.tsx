import { useMemo, useState } from "react";
import {
  Card,
  Upload,
  Radio,
  Select,
  Button,
  Space,
  Typography,
  Alert,
  Divider,
  Row,
  Col,
  message,
  Image,
  Spin,
  Tooltip,
  Empty,
} from "antd";
import {
  FilePdfOutlined,
  DownloadOutlined,
  InboxOutlined,
  PictureOutlined,
  ReloadOutlined,
  ExpandOutlined,
} from "@ant-design/icons";
import type { UploadFile } from "antd";

const { Title, Text, Paragraph } = Typography;
const { Dragger } = Upload;

const DPI_OPTIONS = [
  { label: "72 (快速预览)", value: 72 },
  { label: "150 (推荐)", value: 150 },
  { label: "300 (高清/OCR)", value: 300 },
  { label: "600 (超清)", value: 600 },
];

interface ConvertResult {
  jobId: string;
  files: string[];
  pageCount: number;
  totalPages: number;
  format: "png" | "jpeg";
  dpi: number;
  bytes: number;
  elapsedMs: number;
  expiresAt: number;
}

export default function App() {
  const [file, setFile] = useState<UploadFile | null>(null);
  const [format, setFormat] = useState<"png" | "jpeg">("png");
  const [dpi, setDpi] = useState<number>(150);
  const [quality, setQuality] = useState<number>(90);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ConvertResult | null>(null);

  const handleBefore = (f: File) => {
    setError(null);
    setResult(null);
    if (!/\.pdf$/i.test(f.name) && f.type !== "application/pdf") {
      message.error("仅支持 PDF 文件");
      return false;
    }
    if (f.size > 25 * 1024 * 1024) {
      message.error("文件过大，上限 25MB");
      return false;
    }
    const uf: UploadFile = { uid: String(Date.now()), name: f.name, originFileObj: f as any };
    setFile(uf);
    return false;
  };

  const handleConvert = async () => {
    if (!file) {
      message.warning("请先选择 PDF 文件");
      return;
    }
    const originFile = (file as any).originFileObj || file;
    const fd = new FormData();
    fd.append("file", originFile);
    fd.append("format", format);
    fd.append("dpi", String(dpi));
    fd.append("jpegQuality", String(quality));

    setError(null);
    setResult(null);
    setLoading(true);
    const t0 = Date.now();

    try {
      const resp = await fetch("/api/convert", { method: "POST", body: fd });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.error || `请求失败 (${resp.status})`);
      const r: ConvertResult = data;
      setResult(r);
      message.success(
        `转换完成：${r.pageCount} 页，共 ${(r.bytes / 1024).toFixed(1)} KB，耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`,
      );
    } catch (e: any) {
      const msg = e?.message || "转换失败";
      setError(msg);
      message.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleReset = () => {
    setFile(null);
    setResult(null);
    setError(null);
  };

  const previewUrl = (fname: string) =>
    result ? `/api/preview/${result.jobId}/${encodeURIComponent(fname)}` : "";
  const zipUrl = result ? `/api/zip/${result.jobId}` : "";

  const formatLabel = useMemo(() => (format === "png" ? "PNG (无损)" : "JPEG (有损)"), [format]);
  const canSubmit = !!file && !loading;

  return (
    <div style={{ maxWidth: 1200, margin: "0 auto", padding: "32px 24px 64px" }}>
      <div style={{ textAlign: "center", marginBottom: 32 }}>
        <Title level={2} style={{ marginBottom: 4 }}>
          PDF 转图片
        </Title>
        <Text type="secondary">
          上传 PDF · 选择输出格式与分辨率 · 在线预览、单页下载或 ZIP 打包
        </Text>
      </div>

      <Card
        title={
          <span>
            <FilePdfOutlined /> 1. 选择 PDF 文件
          </span>
        }
        style={{ marginBottom: 16 }}
      >
        <Dragger
          accept=".pdf,application/pdf"
          beforeUpload={handleBefore}
          onRemove={handleReset}
          fileList={file ? [file] : []}
          maxCount={1}
        >
          <p className="ant-upload-drag-icon">
            <InboxOutlined style={{ color: "#3b82f6" }} />
          </p>
          <p className="ant-upload-text">点击或拖拽 PDF 到此处上传</p>
          <p className="ant-upload-hint">单文件 ≤ 25MB，加密 PDF 不支持</p>
        </Dragger>
      </Card>

      <Card
        title={
          <span>
            <PictureOutlined /> 2. 转换参数
          </span>
        }
        style={{ marginBottom: 16 }}
      >
        <Row gutter={[24, 24]}>
          <Col xs={24} md={12}>
            <div style={{ marginBottom: 8 }}>
              <Text strong>图片格式</Text>
            </div>
            <Radio.Group
              value={format}
              onChange={(e) => setFormat(e.target.value)}
              options={[
                { label: "PNG（无损，文字清晰）", value: "png" },
                { label: "JPEG（体积小，适合照片）", value: "jpeg" },
              ]}
              optionType="button"
              buttonStyle="solid"
              style={{ width: "100%" }}
            />
          </Col>
          <Col xs={24} md={12}>
            <div style={{ marginBottom: 8 }}>
              <Text strong>分辨率 (DPI)</Text>
            </div>
            <Select
              style={{ width: "100%" }}
              value={dpi}
              onChange={setDpi}
              options={DPI_OPTIONS}
            />
          </Col>
          {format === "jpeg" && (
            <Col xs={24} md={12}>
              <div style={{ marginBottom: 8 }}>
                <Text strong>JPEG 质量</Text>
                <Text type="secondary" style={{ marginLeft: 8 }}>
                  {quality}
                </Text>
              </div>
              <Select
                style={{ width: "100%" }}
                value={quality}
                onChange={setQuality}
                options={[
                  { label: "60（小）", value: 60 },
                  { label: "75", value: 75 },
                  { label: "85（推荐）", value: 85 },
                  { label: "90", value: 90 },
                  { label: "95（大）", value: 95 },
                ]}
              />
            </Col>
          )}
        </Row>
      </Card>

      <Card style={{ marginBottom: 16 }}>
        <Space size="large" align="center" wrap>
          <Button
            type="primary"
            size="large"
            icon={<DownloadOutlined />}
            onClick={handleConvert}
            disabled={!canSubmit}
            loading={loading}
          >
            {loading ? "正在转换…" : "开始转换"}
          </Button>
          <Button size="large" icon={<ReloadOutlined />} onClick={handleReset} disabled={loading}>
            重置
          </Button>
        </Space>
      </Card>

      {loading && (
        <Card style={{ marginBottom: 16, textAlign: "center" }}>
          <Spin size="large" tip="正在渲染…" />
          <div style={{ marginTop: 16 }}>
            <Alert
              type="info"
              showIcon
              message="正在渲染…"
              description={`当前参数：${formatLabel} @ ${dpi} DPI。页数多或分辨率高可能需要几秒到几十秒，请勿关闭页面。`}
            />
          </div>
        </Card>
      )}

      {error && (
        <Card style={{ marginBottom: 16 }}>
          <Alert type="error" showIcon message="转换失败" description={error} />
        </Card>
      )}

      {result && (
        <Card
          title={
            <span>
              <DownloadOutlined /> 3. 预览与下载
            </span>
          }
          extra={
            <Space>
              <Text type="secondary">
                {result.format.toUpperCase()} · {result.dpi} DPI · {result.pageCount} 页
              </Text>
              <Button
                type="primary"
                size="small"
                icon={<DownloadOutlined />}
                href={zipUrl}
                download={`pdf2img-${result.jobId}.zip`}
              >
                打包下载全部 ({(result.bytes / 1024).toFixed(1)} KB)
              </Button>
            </Space>
          }
          style={{ marginBottom: 16 }}
        >
          <Alert
            type="warning"
            showIcon
            message="预览链接 5 分钟后过期"
            description={`生成时间：${new Date(result.expiresAt - 5 * 60 * 1000).toLocaleTimeString("zh-CN")}`}
            style={{ marginBottom: 16 }}
          />

          {result.files.length === 0 ? (
            <Empty description="没有生成图片" />
          ) : (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
                gap: 16,
              }}
            >
              {result.files.map((fname, idx) => (
                <div
                  key={fname}
                  style={{
                    border: "1px solid #e8e8e8",
                    borderRadius: 8,
                    overflow: "hidden",
                    background: "#fff",
                  }}
                >
                  <div
                    style={{
                      height: 260,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      background: "#f5f5f5",
                      cursor: "zoom-in",
                    }}
                  >
                    <Image
                      src={previewUrl(fname)}
                      alt={`第 ${idx + 1} 页`}
                      style={{ maxHeight: 260, maxWidth: "100%", objectFit: "contain" }}
                      preview={{
                        src: previewUrl(fname),
                      }}
                      fallback="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNDAiIGhlaWdodD0iMzAwIiB2aWV3Qm94PSIwIDAgMjQwIDMwMCI+PHJlY3Qgd2lkdGg9IjI0MCIgaGVpZ2h0PSIzMDAiIGZpbGw9IiNmNWY1ZjUiLz48dGV4dCB4PSIxMjAiIHk9IjE1MCIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZmlsbD0iI2E4YTdhNyIgZm9udC1zaXplPSIxNCI+5Z+65pi+56aB5YmN77yM6Z2i5Y+v5Ye65LqLPC90ZXh0Pjwvc3ZnPg=="
                    />
                  </div>
                  <div
                    style={{
                      padding: "8px 12px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      borderTop: "1px solid #f0f0f0",
                    }}
                  >
                    <Text strong style={{ fontSize: 13 }}>
                      第 {idx + 1} 页
                    </Text>
                    <Space size={4}>
                      <Tooltip title="新窗口打开">
                        <Button
                          type="text"
                          size="small"
                          icon={<ExpandOutlined />}
                          href={previewUrl(fname)}
                          target="_blank"
                          rel="noopener noreferrer"
                        />
                      </Tooltip>
                      <Tooltip title="下载这一页">
                        <Button
                          type="text"
                          size="small"
                          icon={<DownloadOutlined />}
                          href={previewUrl(fname)}
                          download={fname}
                        />
                      </Tooltip>
                    </Space>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      <Divider />

      <Paragraph type="secondary" style={{ textAlign: "center", fontSize: 12 }}>
        PDF → Image · PyMuPDF 渲染引擎 · 单页直取或 ZIP 打包
      </Paragraph>
    </div>
  );
}