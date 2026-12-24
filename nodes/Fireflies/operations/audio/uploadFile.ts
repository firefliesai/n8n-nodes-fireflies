import { IExecuteFunctions, INode, INodeExecutionData, NodeOperationError } from 'n8n-workflow';
import { callGraphQLApi } from '../../transport';
import {
  confirmUploadMutation,
  createUploadUrlMutation,
  handleOperationError,
  toAttendeeInputs,
} from '../../helpers';

/**
 * Direct upload: the three-step flow the API documents for `createUploadUrl`
 * and `confirmUpload`, done in one operation so a workflow can hand the node a
 * binary property instead of a public URL.
 *
 *   1. createUploadUrl -> a pre-signed URL and the meeting id
 *   2. PUT the file bytes to that URL (no Fireflies credentials: the URL is signed)
 *   3. confirmUpload -> transcription is queued
 *
 * The API gates both mutations behind direct-upload access, which is not
 * generally available; without it step 1 fails with `forbidden`.
 */
// n8n-workflow exports isToolType only from 2.6; the package supports older n8n versions
// (peer "n8n-workflow": "*"), so check the tool-variant naming locally.
function isToolNodeType(nodeType: string | undefined): boolean {
  const shortName = nodeType?.split('.').pop();
  return Boolean(shortName && (shortName.endsWith('Tool') || shortName.startsWith('tool')));
}

const toolUploadError = (node: INode, index: number) =>
  new NodeOperationError(node, 'Audio → Upload File cannot run as an AI Agent tool', {
    description:
      "The AI Agent node's tool call passes JSON arguments, not a binary file on the main input. Use Audio → Upload with a public URL, or run the Fireflies node directly with a binary input.",
    itemIndex: index,
  });

export async function uploadFile(
  ef: IExecuteFunctions,
  index: number,
): Promise<INodeExecutionData> {
  try {
    const node = ef.getNode();
    if (ef.isToolExecution?.()) {
      throw toolUploadError(node, index);
    }

    if (isToolNodeType(node.type)) {
      const item = ef.getInputData()[index];
      if (!item?.binary || Object.keys(item.binary).length === 0) {
        throw toolUploadError(node, index);
      }
    }

    const binaryPropertyName = ef.getNodeParameter('binaryPropertyName', index) as string;
    const additionalFields = ef.getNodeParameter('additionalFields', index, {}) as {
      title?: string;
      custom_language?: string;
      content_type?: string;
      attendees?: {
        attendeeValues: Array<{ displayName: string; email: string; phoneNumber: string }>;
      };
    };

    const binaryData = ef.helpers.assertBinaryData(index, binaryPropertyName);
    const fileBuffer = await ef.helpers.getBinaryDataBuffer(index, binaryPropertyName);
    const contentType = additionalFields.content_type || binaryData.mimeType;
    if (!contentType) {
      throw new NodeOperationError(
        ef.getNode(),
        `The binary property "${binaryPropertyName}" has no MIME type; set Content Type`,
        { itemIndex: index },
      );
    }

    const input: Record<string, unknown> = {
      content_type: contentType,
      file_size: fileBuffer.length,
    };
    const title = additionalFields.title || binaryData.fileName;
    if (title) input.title = title;
    if (additionalFields.custom_language) input.custom_language = additionalFields.custom_language;
    const attendees = toAttendeeInputs(additionalFields.attendees?.attendeeValues);
    if (attendees.length) input.attendees = attendees;

    const created = (await callGraphQLApi.call(ef, createUploadUrlMutation, { input }))
      .createUploadUrl as { upload_url: string; meeting_id: string; expires_at: string };

    await ef.helpers.httpRequest({
      method: 'PUT',
      url: created.upload_url,
      body: fileBuffer,
      headers: { 'Content-Type': contentType },
    });

    const confirmed = (
      await callGraphQLApi.call(ef, confirmUploadMutation, {
        input: { meeting_id: created.meeting_id },
      })
    ).confirmUpload;

    return {
      json: {
        success: Boolean(confirmed?.success),
        data: { ...confirmed, meeting_id: confirmed?.meeting_id ?? created.meeting_id },
      },
    };
  } catch (error) {
    return { json: handleOperationError(ef.getNode(), error, ef.continueOnFail(), 'uploadFile') };
  }
}
