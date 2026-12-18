// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {ActionType} from '@constants';
import DatabaseManager from '@database/manager';
import {getThreadById, prepareThreadsFromReceivedPosts, queryThreads, queryThreadsInTeam} from '@queries/servers/thread';
import TestHelper from '@test/test_helper';

import type ServerDataOperator from '@database/operator/server_data_operator';
import type {Database} from '@nozbe/watermelondb';

const serverUrl = 'baseHandler.test.com';
const teamId = 'team-id-1';
const channelId = 'channel-id-1';

describe('thread list and badge visibility', () => {
    beforeEach(async () => {
        await DatabaseManager.init([serverUrl]);
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it.each([
        {replies: 0, unreadReplies: 0, mentions: 2, following: true, visible: true, unread: true},
        {replies: 1, unreadReplies: 0, mentions: 1, following: true, visible: true, unread: true},
        {replies: 1, unreadReplies: 1, mentions: 0, following: true, visible: true, unread: true},
        {replies: 1, unreadReplies: 0, mentions: 0, following: true, visible: true, unread: false},
        {replies: 0, unreadReplies: 0, mentions: 0, following: true, visible: false, unread: false},
        {replies: 0, unreadReplies: 0, mentions: 1, following: false, visible: false, unread: false},
    ])('replies=$replies unread=$unreadReplies mentions=$mentions following=$following', async ({replies, unreadReplies, mentions, following, visible, unread}) => {
        const {database, operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl);
        const post = TestHelper.fakePost({id: 'root', channel_id: channelId, reply_count: replies});
        await operator.handleChannel({channels: [TestHelper.fakeChannel({id: channelId, team_id: teamId})], prepareRecordsOnly: false});
        await operator.handlePosts({actionType: ActionType.POSTS.RECEIVED_IN_CHANNEL, order: [post.id], posts: [post], prepareRecordsOnly: false});
        await operator.handleThreads({
            teamId,
            prepareRecordsOnly: false,
            threads: [{
                id: post.id,
                post,
                reply_count: replies,
                last_reply_at: post.create_at,
                last_viewed_at: 0,
                is_following: following,
                unread_replies: unreadReplies,
                unread_mentions: mentions,
                delete_at: 0,
                lastFetchedAt: 0,
                participants: [],
            }],
        });

        const options = {hasReplies: true, isFollowing: true};
        expect(await queryThreadsInTeam(database, teamId, options).fetchIds()).toEqual(visible ? [post.id] : []);
        expect(await queryThreadsInTeam(database, teamId, {...options, onlyUnreads: true}).fetchIds()).toEqual(unread ? [post.id] : []);
        expect(await queryThreads(database, {teamId, onlyUnreads: true}).fetchIds()).toEqual(unread ? [post.id] : []);
        expect(await queryThreads(database, {teamId: 'other-team', onlyUnreads: true}).fetchIds()).toEqual([]);
    });
});

describe('prepareThreadsFromReceivedPosts', () => {
    let database: Database;
    let operator: ServerDataOperator;

    beforeEach(async () => {
        await DatabaseManager.init([serverUrl]);
        ({database, operator} = DatabaseManager.getServerDatabaseAndOperator(serverUrl));
    });

    afterEach(async () => {
        await DatabaseManager.destroyServerDatabase(serverUrl);
    });

    it('should preserve is_following when the post payload omits the field', async () => {
        const rootPost = TestHelper.fakePost({
            channel_id: channelId,
            id: 'root-post-id',
            create_at: 1,
            reply_count: 1,
        });

        await operator.handleThreads({
            threads: [{
                id: rootPost.id,
                reply_count: 1,
                last_reply_at: 1,
                last_viewed_at: 0,
                participants: [],
                is_following: true,
                unread_replies: 0,
                unread_mentions: 0,
                delete_at: 0,
                lastFetchedAt: 0,
                post: rootPost,
            } as ThreadWithLastFetchedAt],
            prepareRecordsOnly: false,
            teamId,
        });

        const postWithoutFollowFlag = {
            ...rootPost,
            reply_count: 2,
            last_reply_at: 2,
        };
        delete (postWithoutFollowFlag as {is_following?: boolean}).is_following;

        const models = await prepareThreadsFromReceivedPosts(operator, [postWithoutFollowFlag], true);
        expect(models).toHaveLength(1);
        await operator.batchRecords(models, 'prepareThreadsFromReceivedPosts');

        const thread = await getThreadById(database, rootPost.id);
        expect(thread).toBeDefined();
        expect(thread?.isFollowing).toBe(true);
        expect(thread?.replyCount).toBe(2);
    });

    it('should apply an explicit is_following false from the post payload', async () => {
        const rootPost = TestHelper.fakePost({
            channel_id: channelId,
            id: 'root-post-id-2',
            create_at: 1,
            reply_count: 1,
            is_following: true,
        });

        await operator.handleThreads({
            threads: [{
                id: rootPost.id,
                reply_count: 1,
                last_reply_at: 1,
                last_viewed_at: 0,
                participants: [],
                is_following: true,
                unread_replies: 0,
                unread_mentions: 0,
                delete_at: 0,
                lastFetchedAt: 0,
                post: rootPost,
            } as ThreadWithLastFetchedAt],
            prepareRecordsOnly: false,
            teamId,
        });

        const models = await prepareThreadsFromReceivedPosts(operator, [{
            ...rootPost,
            reply_count: 2,
            is_following: false,
        }], true);
        expect(models).toHaveLength(1);
        await operator.batchRecords(models, 'prepareThreadsFromReceivedPosts');

        const thread = await getThreadById(database, rootPost.id);
        expect(thread).toBeDefined();
        expect(thread?.isFollowing).toBe(false);
    });
});
