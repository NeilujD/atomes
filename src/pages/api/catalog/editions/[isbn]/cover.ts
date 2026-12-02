import type { APIRoute } from 'astro';
import { checkAccess } from '../../../../../lib/catalog/access';
import { peerAddress } from '../../../../../lib/server/client-ip';
import { answerCover } from '../../../../../lib/catalog/api';
import { catalog, catalogAccess } from '../../../../../lib/catalog/instance';

export const GET: APIRoute = async (context) => {
  const { params, request } = context;
  const access = checkAccess(request, peerAddress(context), await catalogAccess());
  return 'refused' in access ? access.refused : answerCover(catalog(), params.isbn);
};
