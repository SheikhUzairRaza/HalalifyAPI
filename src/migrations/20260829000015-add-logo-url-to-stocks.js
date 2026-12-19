/**
 * Migration: Add logo_url column to stocks table (populated from Finnhub /stock/profile2)
 */
export default {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('stocks', 'logo_url', {
      type: Sequelize.STRING(500),
      allowNull: true,
      defaultValue: null,
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('stocks', 'logo_url');
  },
};
