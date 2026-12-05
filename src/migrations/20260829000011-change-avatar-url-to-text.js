/**
 * Migration: Change avatar_url column on users table from VARCHAR(500) to TEXT
 * Prevents OAuth failures when Google/CDN profile photo URLs exceed 500 characters.
 */
export default {
  async up(queryInterface, Sequelize) {
    await queryInterface.changeColumn('users', 'avatar_url', {
      type: Sequelize.TEXT,
      allowNull: true,
    });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.changeColumn('users', 'avatar_url', {
      type: Sequelize.STRING(500),
      allowNull: true,
    });
  },
};
