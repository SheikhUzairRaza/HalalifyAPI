/**
 * Migration: Add avatar_thumb_url, avatar_key, and avatar_thumb_key columns to users table
 */
export default {
  async up(queryInterface, Sequelize) {
    const tableInfo = await queryInterface.describeTable('users');

    if (!tableInfo.avatar_thumb_url) {
      await queryInterface.addColumn('users', 'avatar_thumb_url', {
        type: Sequelize.TEXT,
        allowNull: true,
        after: 'avatar_url',
      });
    }

    if (!tableInfo.avatar_key) {
      await queryInterface.addColumn('users', 'avatar_key', {
        type: Sequelize.STRING(255),
        allowNull: true,
        after: 'avatar_thumb_url',
      });
    }

    if (!tableInfo.avatar_thumb_key) {
      await queryInterface.addColumn('users', 'avatar_thumb_key', {
        type: Sequelize.STRING(255),
        allowNull: true,
        after: 'avatar_key',
      });
    }
  },

  async down(queryInterface) {
    const tableInfo = await queryInterface.describeTable('users');

    if (tableInfo.avatar_thumb_key) {
      await queryInterface.removeColumn('users', 'avatar_thumb_key');
    }
    if (tableInfo.avatar_key) {
      await queryInterface.removeColumn('users', 'avatar_key');
    }
    if (tableInfo.avatar_thumb_url) {
      await queryInterface.removeColumn('users', 'avatar_thumb_url');
    }
  },
};
