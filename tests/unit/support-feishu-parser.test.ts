import { describe, expect, it } from "vitest";
import { extractInboundMessage, parseMessageContent } from "@/server/services/support/feishu-parser";

describe("飞书入站消息解析与防自循环", () => {
  it("纯文本去掉 @机器人 占位符", () => {
    const r = parseMessageContent("text", JSON.stringify({ text: "@_user_1 订单没到账  谢谢" }));
    expect(r.text).toBe("订单没到账 谢谢");
    expect(r.imageKeys).toEqual([]);
  });

  it("单图消息提取 image_key", () => {
    const r = parseMessageContent("image", JSON.stringify({ image_key: "img_v2_123" }));
    expect(r.imageKeys).toEqual(["img_v2_123"]);
    expect(r.unsupportedType).toBeNull();
  });

  it("图文混排 post 兼容直接结构与按语言嵌套两种形态,收集文本与全部图片", () => {
    const flat = parseMessageContent(
      "post",
      JSON.stringify({
        title: "问题截图",
        content: [
          [{ tag: "text", text: "第一行" }, { tag: "img", image_key: "k1" }],
          [{ tag: "a", text: "链接文字", href: "https://example.com" }, { tag: "img", img_key: "k2" }],
        ],
      }),
    );
    expect(flat.text).toContain("问题截图");
    expect(flat.text).toContain("第一行");
    expect(flat.text).toContain("链接文字");
    expect(flat.imageKeys).toEqual(["k1", "k2"]);

    const nested = parseMessageContent(
      "post",
      JSON.stringify({ zh_cn: { title: "", content: [[{ tag: "img", image_key: "k3" }]] } }),
    );
    expect(nested.imageKeys).toEqual(["k3"]);
  });

  it("sender_type 非 user(如机器人自己发的消息)一律返回 null,防自循环", () => {
    const payload = {
      event: {
        sender: { sender_type: "app", sender_id: { open_id: "ou_bot" } },
        message: { message_id: "om_bot", chat_id: "oc_1", chat_type: "group", message_type: "text", content: '{"text":"hi"}' },
      },
    };
    expect(extractInboundMessage(payload)).toBeNull();
  });

  it("文件/表情等首版不支持类型给出 unsupportedType 供提示", () => {
    const r = extractInboundMessage({
      event: {
        sender: { sender_type: "user", sender_id: { open_id: "ou_1" } },
        message: { message_id: "om_2", chat_id: "oc_1", chat_type: "group", message_type: "sticker", content: "{}" },
      },
    });
    expect(r?.unsupportedType).toBe("sticker");
  });
});
