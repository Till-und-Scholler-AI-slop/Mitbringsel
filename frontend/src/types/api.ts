/**
 * Short names for the API types. They come from api/openapi.yaml via
 * openapi.gen.ts (`npm run generate:api`), so frontend and backend share one
 * contract; never define an API type here by hand.
 */
import type { components } from './openapi.gen'

type Schemas = components['schemas']

/** Response of GET /api/v1/me, PATCH /api/v1/me and /api/v1/me/display-name. */
export type MeResponse = Schemas['Me']

/** Body of PUT /api/v1/me/display-name. */
export type SetDisplayNameRequest = Schemas['SetDisplayNameRequest']

/** Body of PATCH /api/v1/me: only the preferences to change. */
export type UpdateMeRequest = Schemas['UpdateMeRequest']

/** Response of GET /api/v1/me/deletion-preview: what deleting the account would do. */
export type AccountDeletionPreview = Schemas['AccountDeletionPreview']

/** A group the user owns with other members: needs a successor. */
export type DeletionTransfer = Schemas['DeletionTransfer']

/** A group the user owns alone: deleted with the account. */
export type DeletionGroup = Schemas['DeletionGroup']

/** A group the user just leaves when the account is deleted. */
export type DeletionLeave = Schemas['DeletionLeave']

/** Body of DELETE /api/v1/me: the successors and the groups to delete. */
export type DeleteMeRequest = Schemas['DeleteMeRequest']

/** Color scheme preference of a user. */
export type Theme = Schemas['Theme']

/** Body of POST /api/v1/auth/dev/login. */
export type DevLoginRequest = Schemas['DevLoginRequest']

/** A group with its members, as sent by GET /api/v1/groups. */
export type Group = Schemas['Group']

/** Response of GET /api/v1/groups. */
export type GroupListResponse = Schemas['GroupList']

export type GroupMember = Schemas['GroupMember']

/** The role of a member: one owner per group, then admins and members. */
export type Role = Schemas['Role']

/** Body of POST /api/v1/groups and PATCH /api/v1/groups/{groupId}. */
export type GroupNameRequest = Schemas['GroupNameRequest']

/** Body of PUT /api/v1/groups/{groupId}/members/{userId}/role. */
export type SetRoleRequest = Schemas['SetRoleRequest']

/** What an invite link leads to, as sent by GET /api/v1/invites/{token}. */
export type InvitePreview = Schemas['InvitePreview']

/** An open invite link of a group, without its token (GET /api/v1/groups/{groupId}/invites). */
export type Invite = Schemas['Invite']

/** Response of GET /api/v1/groups/{groupId}/invites. */
export type InviteList = Schemas['InviteList']

/** Response of POST /api/v1/groups/{groupId}/invites: the only time the token is sent. */
export type InviteCreated = Schemas['InviteCreated']

/** Response of POST /api/v1/invites/{token}/accept. */
export type InviteAccepted = Schemas['InviteAccepted']

/** A shopping list of a group (GET /api/v1/lists/{listId}). */
export type List = Schemas['List']

/** Response of GET /api/v1/groups/{groupId}/lists. */
export type ListListResponse = Schemas['ListList']

/** Body of POST /api/v1/groups/{groupId}/lists and PATCH /api/v1/lists/{listId}. */
export type ListRequest = Schemas['ListRequest']

/** The sticker shown next to a list's name. */
export type ListIcon = Schemas['ListIcon']

/** Body of PUT /api/v1/lists/{listId}/archived. */
export type SetListArchivedRequest = Schemas['SetListArchivedRequest']

/** An item of a list (GET /api/v1/items/{itemId}). */
export type Item = Schemas['Item']

/** Response of GET /api/v1/lists/{listId}/items. */
export type ItemListResponse = Schemas['ItemList']

/** Response of GET /api/v1/groups/{groupId}/items: the active lists it covers and their items. */
export type GroupItemList = Schemas['GroupItemList']

/** Body of POST /api/v1/lists/{listId}/items. */
export type CreateItemRequest = Schemas['CreateItemRequest']

/** Body of PATCH /api/v1/items/{itemId}: only the fields to change. */
export type UpdateItemRequest = Schemas['UpdateItemRequest']

/** Body of POST /api/v1/lists/{listId}/items/batch: the ingredients of a recipe. */
export type AddItemsBatchRequest = Schemas['AddItemsBatchRequest']

/** A new item in a batch; its ID comes from the client. */
export type BatchNewItem = Schemas['BatchNewItem']

/** A new total for an item on the list, with the item to create if it is gone. */
export type BatchItemUpdate = Schemas['BatchItemUpdate']

/** Response of POST /api/v1/lists/{listId}/items/batch: every named item as it is now. */
export type AddItemsBatchResult = Schemas['AddItemsBatchResult']

/** Body of POST /api/v1/lists/{listId}/items/remove-checked. */
export type RemoveCheckedItemsRequest = Schemas['RemoveCheckedItemsRequest']

/** Response of POST /api/v1/lists/{listId}/items/remove-checked. */
export type RemovedItems = Schemas['RemovedItems']

/** One deleted item with the serverSeq of its deletion. */
export type DeletedItem = Schemas['DeletedItem']

/** How a quantity is measured (piece, g, kg, ml, l, pack). */
export type Unit = Schemas['Unit']

/** One change in a group's activity feed (GET /api/v1/groups/{groupId}/activity). */
export type ActivityEntry = Schemas['ActivityEntry']

/** One page of a group's activity feed, newest first, with a cursor for older pages. */
export type ActivityList = Schemas['ActivityList']

/** What happened to an item (or checked items) in an activity entry. */
export type ActivityKind = Schemas['ActivityKind']

/** Extra kind-specific fields on an activity entry (e.g. changed fields, count, fromListId). */
export type ActivityDetail = Schemas['ActivityDetail']

/** Which item fields changed in a `changed` activity entry. */
export type ActivityChangedField = Schemas['ActivityChangedField']

/** One remembered item suggestion of a household (GET /api/v1/groups/{groupId}/suggestions). */
export type ItemSuggestion = Schemas['ItemSuggestion']

/** Response of GET /api/v1/groups/{groupId}/suggestions. */
export type ItemSuggestionList = Schemas['ItemSuggestionList']

/** Body of PUT /api/v1/groups/{groupId}/item-categories: the category of an item name. */
export type SetItemCategoryRequest = Schemas['SetItemCategoryRequest']

/** A recipe as the server stores it (GET /api/v1/recipes/{recipeId}). */
export type Recipe = Schemas['Recipe']

/** Everything the author edits; sent as a whole on create and replace. */
export type RecipeContent = Schemas['RecipeContent']

/** One ingredient line as the client sends it, inside RecipeContent. */
export type RecipeIngredientInput = Schemas['RecipeIngredientInput']

/** One ingredient line as the server answers it, inside Recipe. */
export type RecipeIngredient = Schemas['RecipeIngredient']

/** One entry of the recipe collection (GET /api/v1/me/recipes). */
export type RecipeSummary = Schemas['RecipeSummary']

/** Response of GET /api/v1/me/recipes. */
export type RecipeCollection = Schemas['RecipeCollection']

/** Response of GET /api/v1/recipes?ids=…. */
export type RecipeList = Schemas['RecipeList']

/** Body of POST /api/v1/recipes. */
export type CreateRecipeRequest = Schemas['CreateRecipeRequest']

/** Body of PUT /api/v1/recipes/{recipeId}. */
export type ReplaceRecipeRequest = Schemas['ReplaceRecipeRequest']

/** Who may read a recipe besides its author. */
export type RecipeVisibility = Schemas['RecipeVisibility']

/** The one image of a recipe and which part of it is shown (ADR 0018). */
export type RecipeImage = Schemas['RecipeImage']

/** `image` and `imageSeq` as every answer with a recipe has them. */
export type RecipeImageState = Schemas['RecipeImageState']

/** The two files of an image: `large` and `preview`. */
export type RecipeImageSize = Schemas['RecipeImageSize']

/** The JSON part of PUT /api/v1/recipes/{recipeId}/image. */
export type RecipeImageMeta = Schemas['RecipeImageMeta']

/** Body of PUT /api/v1/recipes/{recipeId}/image/crop. */
export type SetRecipeImageCropRequest = Schemas['SetRecipeImageCropRequest']

/** Why a recipe is in the collection (mine, saved, household). */
export type RecipeRelation = Schemas['RecipeRelation']

export type RecipeCourse = Schemas['RecipeCourse']
export type RecipeDiet = Schemas['RecipeDiet']
export type RecipeDifficulty = Schemas['RecipeDifficulty']
export type RecipeSeason = Schemas['RecipeSeason']
export type RecipeCuisine = Schemas['RecipeCuisine']

/** How a recipe ingredient is measured; a superset of the item Unit. */
export type IngredientUnit = Schemas['IngredientUnit']

/** Error body of every failed API call: the backend sends codes, not texts. */
export type ApiErrorBody = Schemas['Error']

/** Every error code the backend can send. */
export type ApiErrorCode = Schemas['ErrorCode']

/** Any message the server sends over the WebSocket (GET /api/v1/ws). */
export type ServerMessage = Schemas['ServerMessage']

/** Any message the client sends over the WebSocket. */
export type ClientMessage = Schemas['ClientMessage']

/** The `type` values of ServerMessage, e.g. 'ready' | 'itemChanged' | …. */
export type ServerMessageType = ServerMessage['type']

/** The one ServerMessage with this `type`, so a handler sees the matching `payload`. */
export type ServerMessageOf<T extends ServerMessageType> = Extract<ServerMessage, { type: T }>
