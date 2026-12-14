import type { TurnBrief } from '@murder-loop-ai/ai-contracts';
import type { GameState } from '@murder-loop-ai/shared';

export const EXTERNAL_ASSISTANT_ID = 'external_assistant';

export interface ExternalServiceReply {
  id: string;
  actorId: typeof EXTERNAL_ASSISTANT_ID;
  subject: typeof EXTERNAL_ASSISTANT_ID;
  summary: string;
  facts: string[];
}

/**
 * Host-owned, read-only external-service responses. These events may confirm
 * delivered assets and public information, never plot routes, clues, endings,
 * Killer knowledge, or any other hidden world state.
 */
export function resolveExternalAssistantReplies(
  state: GameState,
  brief: TurnBrief,
): ExternalServiceReply[] {
  if (!state.phoneFunctional) return [];
  return brief.communications
    .filter((communication) => communication.recipientIds.includes(EXTERNAL_ASSISTANT_ID))
    .map((communication) => {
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
        .filter((asset) => (
          asset && asset.accessibleToActorIds.includes(EXTERNAL_ASSISTANT_ID)
        ));
      const sourceEntityIds = new Set(
        deliveredAssets.flatMap((asset) => asset.sourceEntityIds),
      );
      const hasImage = deliveredAssets.some((asset) => asset.kind === 'image');
      const asksAboutMedicine = sourceEntityIds.has('package_medicine_blister')
        || /药板|药片|泡罩/.test(requestText);
      const serviceName = /豆包/.test(requestText) ? '豆包' : '手机助手';

      let summary: string;
      if (asksAboutMedicine && hasImage) {
        summary = `${serviceName}根据照片给出了保守判断：只能确认这是常见的泡罩包装，单凭目前拍到的外观，无法可靠识别药名和成分。若能拍清药板背面的通用名或包装说明，才能继续核对。`;
      } else if (hasImage) {
        summary = `${serviceName}已经收到照片，但目前能够核对的公开信息不足，无法仅凭这张图片得出可靠结论。照片和这次询问记录仍保留在你的手机中。`;
      } else {
        summary = `${serviceName}回复：仅凭这段描述，暂时无法确认具体物品。若能提供清晰的名称、包装或照片，可以进一步核对。`;
      }

      return {
        id: `service.external_assistant.${safeId(communication.id)}`,
        actorId: EXTERNAL_ASSISTANT_ID,
        subject: EXTERNAL_ASSISTANT_ID,
        summary,
        facts: [
          'external_service_response:external_assistant',
          `external_service_request:${communication.id}`,
          ...(hasImage ? ['external_service_image_received:true'] : []),
          ...(asksAboutMedicine ? ['external_service_subject:package_medicine_blister'] : []),
        ],
      };
    });
}

function safeId(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, '-');
}
