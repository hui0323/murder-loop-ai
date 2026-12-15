import type { TurnBrief } from '@murder-loop-ai/ai-contracts';
import type { GameState } from '@murder-loop-ai/shared';

export const EXTERNAL_ASSISTANT_ID = 'external_assistant';
export const EXTERNAL_SERVICE_IDS = {
  assistant: EXTERNAL_ASSISTANT_ID,
  socialFeed: 'social_feed',
  webSearch: 'web_search',
} as const;

export type ExternalServiceId = typeof EXTERNAL_SERVICE_IDS[keyof typeof EXTERNAL_SERVICE_IDS];

export interface ExternalServiceReply {
  id: string;
  actorId: ExternalServiceId;
  subject: ExternalServiceId;
  summary: string;
  facts: string[];
}

export function externalServiceIdForText(text: string): ExternalServiceId | undefined {
  if (/豆包|AI助手|手机助手|智能助手/i.test(text)) return EXTERNAL_ASSISTANT_ID;
  if (/小红书|社交平台|网友|帖子|朋友圈/.test(text)) return EXTERNAL_SERVICE_IDS.socialFeed;
  if (/浏览器|搜索|搜一下|百度|谷歌|网页|地图/.test(text)) return EXTERNAL_SERVICE_IDS.webSearch;
  return undefined;
}

/**
 * Host-owned, read-only external-service responses. These events may confirm
 * delivered assets and public information, never plot routes, clues, endings,
 * Killer knowledge, or any other hidden world state.
 */
export function resolveExternalServiceReplies(
  state: GameState,
  brief: TurnBrief,
): ExternalServiceReply[] {
  if (!state.phoneFunctional) return [];
  return brief.communications.flatMap((communication) => {
    const serviceId = communication.recipientIds.find((recipientId) => (
      (Object.values(EXTERNAL_SERVICE_IDS) as string[]).includes(recipientId)
    )) as ExternalServiceId | undefined;
    if (!serviceId) return [];
    const action = brief.orderedActions.find((candidate) => (
      candidate.actionId === communication.actionId
    ));
    const requestText = [
      communication.contentSummary,
      action?.originalSpan.text,
      action?.method,
      action?.desiredOutcome,
    ].filter(Boolean).join(' ');
    const deliveredAssets = communication.attachmentHandleIds
      .map((assetId) => state.assets[assetId])
      .filter((asset) => asset && asset.accessibleToActorIds.includes(serviceId));
    const sourceEntityIds = new Set(deliveredAssets.flatMap((asset) => asset.sourceEntityIds));
    const hasImage = deliveredAssets.some((asset) => asset.kind === 'image');
    const asksAboutMedicine = sourceEntityIds.has('package_medicine_blister')
      || /药板|药片|泡罩/.test(requestText);
    const asksAboutApartment = /青荷公寓|这栋公寓|这栋楼|503/.test(requestText);

    let summary: string;
    if (serviceId === EXTERNAL_SERVICE_IDS.socialFeed) {
      summary = asksAboutApartment
        ? '你刷了一会儿小红书，没有看到能核实青荷公寓503或陈怀民情况的可靠讨论。附近的转租和生活信息，不能证明房间里正在发生什么。'
        : '你刷了一会儿小红书，推荐内容大多是日常信息，没有得到与当前处境有关的新线索。';
    } else if (serviceId === EXTERNAL_SERVICE_IDS.webSearch) {
      summary = asksAboutApartment
        ? '搜索结果主要是青荷公寓的地图和出租信息，没有能验证503当前情况的公开记录。地图能确认大致位置，不能证明房间里正在发生什么。'
        : '你打开浏览器搜索了一圈，没有找到能够核实当前情况的新信息。';
    } else {
      const serviceName = /豆包/.test(requestText) ? '豆包' : '手机助手';
      if (asksAboutMedicine && hasImage) {
        summary = `${serviceName}根据照片给出了保守判断：只能确认这是常见的泡罩包装，单凭目前拍到的外观，无法可靠识别药名和成分。若能拍清药板背面的通用名或包装说明，才能继续核对。`;
      } else if (hasImage) {
        summary = `${serviceName}已经收到照片，但目前能够核对的公开信息不足，无法仅凭这张图片得出可靠结论。照片和这次询问记录仍保留在你的手机中。`;
      } else {
        summary = `${serviceName}回复：仅凭这段描述，暂时无法确认具体物品。若能提供清晰的名称、包装或照片，可以进一步核对。`;
      }
    }

    return [{
      id: `service.${serviceId}.${safeId(communication.id)}`,
      actorId: serviceId,
      subject: serviceId,
      summary,
      facts: [
        `external_service_response:${serviceId}`,
        `external_service_request:${communication.id}`,
        ...(hasImage ? ['external_service_image_received:true'] : []),
        ...(asksAboutMedicine ? ['external_service_subject:package_medicine_blister'] : []),
      ],
    }];
  });
}

function safeId(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, '-');
}
